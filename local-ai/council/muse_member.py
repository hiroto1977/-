"""Meta の Muse（Meta Model API）を、村の会議に出る任意の外部委員にする。標準ライブラリのみ。

- 既定は「鍵が無ければ何もしない」。META_API_KEY が無い・API がエラー・時間切れのときは None を返し、
  呼び出し側は Muse を飛ばして従来どおりローカルモデルだけで会議を続ける。
- 呼び出しは OpenAI 互換の Chat Completions（POST {base}/chat/completions）1 本だけ。
  ツール・関数呼び出し・シェル・ファイル操作の経路は持たない（テキストを返すだけ）。
- 費用の暴走を防ぐ: 会議ごとの回数上限、1 日の費用上限（既定 1 ドル、再起動しても残る）、
  連続失敗時の一時停止。使ったトークンと費用は毎回ログに残す。
- 鍵はログにも例外文にも出さない。https 以外（127.0.0.1 の検査用を除く）には鍵を送らない。リダイレクトは追わない。

公式資料（2026-11-29 時点）:
  認証           https://dev.meta.ai/docs/authentication.md         （Authorization: Bearer <鍵>）
  SDK/基準URL    https://dev.meta.ai/docs/sdks                      （https://api.meta.ai/v1、OpenAI 互換）
  Chat Completions https://dev.meta.ai/docs/protocols/chat-completions.md
                 （max_completion_tokens / reasoning_effort。reasoning モデルは stop 非対応。usage は prompt_tokens / completion_tokens）
  モデル         https://dev.meta.ai/docs/muse-spark                （muse-spark-1.3 を新規向けに推奨。Standard モードは学習に使われない）
  料金           https://dev.meta.ai/docs/pricing-rate-limits       （Spark Standard: 入力 1.25 ドル / 出力 4.25 ドル、各 100 万トークン）
  利用可能地域   https://dev.meta.ai/legal/geographic-use-policy    （制限地域に日本は無い。ただし日本での課金可否は実機未確認）
"""
import datetime, json, os, threading, time, urllib.parse, urllib.request, urllib.error

ID = "muse"
NAME = "Muse"
TITLE = "Muse（Meta・外部委員）"
TIER = "外部委員"

DEFAULT_BASE_URL = "https://api.meta.ai/v1"
DEFAULT_MODEL = "muse-spark-1.3"          # Standard モード。-contributor は学習利用に同意する別 ID なので使わない
DEFAULT_PRICE_IN = 1.25                    # ドル / 100 万入力トークン（キャッシュ割引は無視して高めに見積もる）
DEFAULT_PRICE_OUT = 4.25                   # ドル / 100 万出力トークン（推論トークンも出力として課金される）
MAX_BODY_BYTES = 262144
_LOCAL_HOSTS = ("127.0.0.1", "localhost", "::1")


def _env_float(env, name, default, lo=0.0):
    try:
        v = float(env.get(name, default))
        return v if v == v and v >= lo and v != float("inf") else float(default)
    except (TypeError, ValueError):
        return float(default)


def _env_int(env, name, default, lo=0):
    try:
        v = int(env.get(name, default))
        return v if v >= lo else int(default)
    except (TypeError, ValueError):
        return int(default)


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """鍵つきの要求を別のURLへ転送させない。"""
    def redirect_request(self, *a, **k):
        return None


class MuseMember:
    def __init__(self, here, log=None, env=None, clock=time.time, today=None, opener=None):
        env = os.environ if env is None else env
        self._key = (env.get("META_API_KEY") or "").strip()
        self.switch_on = env.get("COUNCIL_MUSE", "1") != "0"
        self.base_url = (env.get("COUNCIL_MUSE_BASE_URL") or DEFAULT_BASE_URL).rstrip("/")
        self.model = (env.get("COUNCIL_MUSE_MODEL") or DEFAULT_MODEL).strip()
        self.timeout = _env_float(env, "COUNCIL_MUSE_TIMEOUT", 60, lo=1)
        self.max_calls = _env_int(env, "COUNCIL_MUSE_MAX_CALLS_PER_MEETING", 1)
        self.daily_usd = _env_float(env, "COUNCIL_MUSE_DAILY_USD", 1.0)
        self.max_out = _env_int(env, "COUNCIL_MUSE_MAX_TOKENS", 1200, lo=16)
        self.max_prompt_chars = _env_int(env, "COUNCIL_MUSE_MAX_PROMPT_CHARS", 6000, lo=200)
        self.effort = (env.get("COUNCIL_MUSE_REASONING") or "minimal").strip()
        self.price_in = _env_float(env, "COUNCIL_MUSE_PRICE_IN", DEFAULT_PRICE_IN)
        self.price_out = _env_float(env, "COUNCIL_MUSE_PRICE_OUT", DEFAULT_PRICE_OUT)
        self.state_path = os.path.join(here, "muse_usage.json")
        self._log = log or (lambda m: None)
        self._clock = clock
        self._today = today or (lambda: datetime.date.today().isoformat())
        self._opener = opener or urllib.request.build_opener(_NoRedirect)
        self._lock = threading.Lock()
        self._meeting_calls = 0
        self._fails = 0
        self._pause_until = 0.0
        self._warned = set()

    # ---- 状態 ----
    def _scrub(self, s):
        s = str(s)
        if self._key:
            s = s.replace(self._key, "***")
        return s

    def log(self, msg):
        try:
            self._log("Muse: " + self._scrub(msg))
        except Exception:
            pass

    def _warn_once(self, tag, msg):
        if tag not in self._warned:
            self._warned.add(tag)
            self.log(msg)

    def _url_ok(self):
        try:
            u = urllib.parse.urlparse(self.base_url)
        except Exception:
            return False
        if u.scheme == "https" and u.hostname:
            return True
        return u.scheme == "http" and u.hostname in _LOCAL_HOSTS

    def enabled(self):
        """鍵があり、スイッチが入り、基準URLが安全なときだけ True。理由は 1 回だけログに残す。"""
        if not self.switch_on:
            return False
        if not self._key:
            self._warn_once("nokey", "META_API_KEY が無いため Muse は不参加（ローカルモデルだけで会議を続けます）")
            return False
        if not self._url_ok():
            self._warn_once("url", "基準URLが https ではないため Muse は不参加（鍵は送りません）")
            return False
        return True

    def info(self):
        """画面・診断用。鍵は含めない。"""
        u = self._load()
        return {"enabled": self.enabled(), "model": self.model, "daily_usd": self.daily_usd,
                "spent_usd": round(u["cost_usd"], 6), "calls_today": u["calls"],
                "meeting_calls": self._meeting_calls, "max_calls_per_meeting": self.max_calls}

    def begin_meeting(self):
        self._meeting_calls = 0

    # ---- 1 日の使用量（ファイルに残す。再起動しても上限は戻らない） ----
    def _load(self):
        today = self._today()
        try:
            with open(self.state_path, encoding="utf-8") as f:
                d = json.load(f)
            if isinstance(d, dict) and d.get("date") == today:
                return {"date": today, "calls": int(d.get("calls", 0)), "prompt_tokens": int(d.get("prompt_tokens", 0)),
                        "completion_tokens": int(d.get("completion_tokens", 0)), "cost_usd": float(d.get("cost_usd", 0.0))}
        except FileNotFoundError:
            pass
        except Exception:
            # 壊れていたら「使い切り」とみなして呼ばない側に倒す（費用の暴走より不参加を選ぶ）
            return {"date": today, "calls": 0, "prompt_tokens": 0, "completion_tokens": 0, "cost_usd": float(self.daily_usd)}
        return {"date": today, "calls": 0, "prompt_tokens": 0, "completion_tokens": 0, "cost_usd": 0.0}

    def _save(self, u):
        tmp = self.state_path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(u, f)
        os.replace(tmp, self.state_path)

    def cost_of(self, prompt_tokens, completion_tokens):
        return (prompt_tokens * self.price_in + completion_tokens * self.price_out) / 1e6

    def _worst_case(self, prompt_chars):
        """入力は 1 文字 1 トークンまで、出力は上限いっぱいと見積もった最大費用。"""
        return self.cost_of(prompt_chars, self.max_out)

    # ---- 呼び出し ----
    def ask(self, system, user):
        """成功なら本文、不参加・上限・失敗なら None。例外は外へ出さない。"""
        try:
            return self._ask(system, user)
        except Exception as e:  # noqa: 会議を止めない
            self._fail("想定外の失敗 " + type(e).__name__, 0)
            return None

    def _ask(self, system, user):
        if not self.enabled():
            return None
        with self._lock:
            now = self._clock()
            if now < self._pause_until:
                return None
            if self._meeting_calls >= self.max_calls:
                self.log(f"この会議での呼び出し上限（{self.max_calls}回）に達したため省略")
                return None
            system = (system or "")[: self.max_prompt_chars]
            user = (user or "")[: self.max_prompt_chars]
            u = self._load()
            worst = self._worst_case(len(system) + len(user))
            if u["cost_usd"] + worst > self.daily_usd:
                self.log(f"1日の費用上限 ${self.daily_usd:.2f} に達する見込みのため省略（本日 ${u['cost_usd']:.4f}・今回の最大 ${worst:.4f}）")
                return None
            self._meeting_calls += 1          # 失敗しても数える（再試行で費用が増えないように）
        body = json.dumps({"model": self.model, "max_completion_tokens": self.max_out, "reasoning_effort": self.effort,
                           "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}]},
                          ensure_ascii=False).encode("utf-8")
        req = urllib.request.Request(self.base_url + "/chat/completions", body, method="POST",
                                     headers={"Content-Type": "application/json", "Authorization": "Bearer " + self._key})
        try:
            with self._opener.open(req, timeout=self.timeout) as r:
                raw = r.read(MAX_BODY_BYTES + 1)
            if len(raw) > MAX_BODY_BYTES:
                return self._fail("応答が大きすぎるため破棄", 0)
            data = json.loads(raw.decode("utf-8"))
        except urllib.error.HTTPError as e:
            detail = ""
            try:
                detail = e.read(300).decode("utf-8", "replace")
            except Exception:
                pass
            return self._fail(f"HTTP {e.code} {detail[:160]}", e.code)
        except Exception as e:
            return self._fail(type(e).__name__ + "（時間切れ・接続失敗・不正な応答）", 0)
        usage = data.get("usage") if isinstance(data, dict) else None
        pt = ct = 0
        if isinstance(usage, dict):
            pt = int(usage.get("prompt_tokens") or usage.get("input_tokens") or 0)
            ct = int(usage.get("completion_tokens") or usage.get("output_tokens") or 0)
        self._record(pt, ct)
        text = ""
        try:
            text = data["choices"][0]["message"]["content"]
        except Exception:
            pass
        if not isinstance(text, str) or not text.strip():
            return self._fail("本文が空（finish_reason=%s）" % _finish(data), 0, record_failure=False)
        with self._lock:
            self._fails = 0
        return text.strip()

    def _record(self, pt, ct):
        with self._lock:
            u = self._load()
            c = self.cost_of(pt, ct)
            u["calls"] += 1; u["prompt_tokens"] += pt; u["completion_tokens"] += ct; u["cost_usd"] = round(u["cost_usd"] + c, 8)
            try:
                self._save(u)
            except Exception as e:
                self.log("使用量の保存に失敗 " + type(e).__name__)
        self.log(f"呼び出し model={self.model} 入力={pt} 出力={ct} トークン 費用≈${c:.5f} 本日計=${u['cost_usd']:.5f}/${self.daily_usd:.2f}（{u['calls']}回）")

    def _fail(self, why, code, record_failure=True):
        """失敗を記録して None を返す。連続失敗・認証エラー・429 は一定時間おやすみ。"""
        with self._lock:
            if record_failure:
                self._fails += 1
            if code in (401, 403):
                self._pause_until = self._clock() + 3600
                tail = "（鍵・権限を確認してください。1時間は呼びません）"
            elif code in (402, 429) or self._fails >= 3:
                self._pause_until = self._clock() + 600
                tail = "（10分は呼びません）"
            else:
                tail = ""
        self.log("呼び出し失敗: " + why + tail + " → Muse を飛ばして会議を続けます")
        return None


def _finish(data):
    try:
        return str(data["choices"][0].get("finish_reason"))
    except Exception:
        return "不明"
