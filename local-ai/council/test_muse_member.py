"""Meta Muse（Meta Model API）を任意の外部委員にする仕組みの検査。

実際の Meta には繋がない。127.0.0.1 の OpenAI 互換モックサーバーで、鍵なし・成功・エラー・時間切れ・
費用上限・会議ごとの上限・鍵の非露出・リダイレクト非追従・固定決定ロックの検査を確かめる。
"""
import json, os, shutil, sys, tempfile, threading, time, unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import muse_member  # noqa: E402

KEY = "LLM_1234567890_testsecretvalue"


class Mock:
    """1 台のモック。hits に受けた要求を残す。mode で応答を切り替える。"""
    def __init__(self):
        self.hits, self.mode, self.reply, self.usage, self.delay, self.redirect_to = [], "ok", "外部の目で見ると、停止の理由を先に記録する選択肢があります。", {"prompt_tokens": 400, "completion_tokens": 100}, 0, None
        outer = self

        class H(BaseHTTPRequestHandler):
            def log_message(self, *a): pass
            def do_POST(self):
                n = int(self.headers.get("Content-Length") or 0)
                body = json.loads(self.rfile.read(n) or b"{}")
                outer.hits.append({"path": self.path, "auth": self.headers.get("Authorization"), "body": body})
                if outer.delay: time.sleep(outer.delay)
                if outer.mode == "redirect":
                    self.send_response(302); self.send_header("Location", outer.redirect_to); self.end_headers(); return
                if outer.mode in ("401", "429", "500"):
                    msg = json.dumps({"error": {"message": "bad key " + (self.headers.get("Authorization") or "")}}).encode()
                    self.send_response(int(outer.mode)); self.send_header("Content-Type", "application/json"); self.end_headers(); self.wfile.write(msg); return
                if outer.mode == "garbage":
                    self.send_response(200); self.end_headers(); self.wfile.write(b"not json"); return
                payload = {"choices": [{"message": {"role": "assistant", "content": outer.reply}, "finish_reason": "stop"}], "usage": outer.usage}
                out = json.dumps(payload, ensure_ascii=False).encode()
                self.send_response(200); self.send_header("Content-Type", "application/json"); self.end_headers(); self.wfile.write(out)
        self.srv = ThreadingHTTPServer(("127.0.0.1", 0), H)
        self.srv.daemon_threads = True
        self.url = f"http://127.0.0.1:{self.srv.server_address[1]}/v1"
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()

    def close(self):
        self.srv.shutdown(); self.srv.server_close()


class MuseModuleTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="muse-test-")
        self.m = Mock()
        self.logs = []

    def tearDown(self):
        self.m.close(); shutil.rmtree(self.tmp, ignore_errors=True)

    def member(self, **env):
        e = {"META_API_KEY": KEY, "COUNCIL_MUSE_BASE_URL": self.m.url}
        e.update(env)
        e = {k: v for k, v in e.items() if v is not None}
        return muse_member.MuseMember(self.tmp, log=self.logs.append, env=e)

    def usage(self):
        with open(os.path.join(self.tmp, "muse_usage.json"), encoding="utf-8") as f:
            return json.load(f)

    def test_no_key_does_nothing_and_never_calls(self):
        mm = self.member(META_API_KEY=None)
        self.assertFalse(mm.enabled())
        self.assertIsNone(mm.ask("s", "u"))
        self.assertEqual(self.m.hits, [])
        self.assertFalse(os.path.exists(os.path.join(self.tmp, "muse_usage.json")))
        self.assertEqual(len([l for l in self.logs if "META_API_KEY" in l]), 1, "理由は1回だけ")
        mm.ask("s", "u")
        self.assertEqual(len([l for l in self.logs if "META_API_KEY" in l]), 1)

    def test_blank_key_and_switch_off(self):
        self.assertFalse(self.member(META_API_KEY="   ").enabled())
        mm = self.member(COUNCIL_MUSE="0")
        self.assertFalse(mm.enabled()); self.assertIsNone(mm.ask("s", "u")); self.assertEqual(self.m.hits, [])

    def test_success_request_shape_and_usage(self):
        mm = self.member()
        out = mm.ask("システム文", "ユーザー文")
        self.assertIn("停止の理由", out)
        h = self.m.hits[0]
        self.assertEqual(h["path"], "/v1/chat/completions")
        self.assertEqual(h["auth"], "Bearer " + KEY)
        b = h["body"]
        self.assertEqual(b["model"], "muse-spark-1.3")
        self.assertEqual(b["reasoning_effort"], "minimal")
        self.assertEqual(b["max_completion_tokens"], 1200)
        self.assertNotIn("stop", b, "reasoning モデルは stop 非対応")
        self.assertNotIn("tools", b); self.assertNotIn("functions", b)
        self.assertEqual([x["role"] for x in b["messages"]], ["system", "user"])
        u = self.usage()
        self.assertEqual((u["calls"], u["prompt_tokens"], u["completion_tokens"]), (1, 400, 100))
        self.assertAlmostEqual(u["cost_usd"], (400 * 1.25 + 100 * 4.25) / 1e6, places=8)
        line = [l for l in self.logs if "入力=400" in l][0]
        self.assertIn("出力=100", line); self.assertIn("muse-spark-1.3", line)

    def test_http_error_returns_none_and_never_logs_key(self):
        self.m.mode = "500"
        mm = self.member()
        self.assertIsNone(mm.ask("s", "u"))
        self.assertTrue(any("HTTP 500" in l for l in self.logs))
        self.assertFalse(any(KEY in l for l in self.logs), "エラー本文が鍵を含んでも伏せる")
        self.assertFalse(os.path.exists(os.path.join(self.tmp, "muse_usage.json")), "失敗は課金に数えない")

    def test_garbage_and_empty_body(self):
        self.m.mode = "garbage"
        self.assertIsNone(self.member().ask("s", "u"))
        self.m.mode = "ok"; self.m.reply = "   "
        mm = self.member()
        self.assertIsNone(mm.ask("s", "u"))
        self.assertEqual(self.usage()["calls"], 1, "本文が空でもトークンは課金されるので数える")

    def test_timeout_returns_none(self):
        self.m.delay = 2.5
        mm = self.member(COUNCIL_MUSE_TIMEOUT="1")
        t0 = time.time()
        self.assertIsNone(mm.ask("s", "u"))
        self.assertLess(time.time() - t0, 2.4)
        self.assertTrue(any("失敗" in l for l in self.logs))

    def test_auth_error_pauses_an_hour(self):
        self.m.mode = "401"
        now = [1000.0]
        mm = muse_member.MuseMember(self.tmp, log=self.logs.append, clock=lambda: now[0],
                                    env={"META_API_KEY": KEY, "COUNCIL_MUSE_BASE_URL": self.m.url, "COUNCIL_MUSE_MAX_CALLS_PER_MEETING": "50"})
        self.assertIsNone(mm.ask("s", "u")); self.assertEqual(len(self.m.hits), 1)
        self.assertIsNone(mm.ask("s", "u")); self.assertEqual(len(self.m.hits), 1, "おやすみ中は呼ばない")
        now[0] += 3601
        self.m.mode = "ok"
        self.assertIsNotNone(mm.ask("s", "u")); self.assertEqual(len(self.m.hits), 2)

    def test_three_failures_pause_ten_minutes(self):
        self.m.mode = "500"
        now = [0.0]
        mm = muse_member.MuseMember(self.tmp, log=self.logs.append, clock=lambda: now[0],
                                    env={"META_API_KEY": KEY, "COUNCIL_MUSE_BASE_URL": self.m.url, "COUNCIL_MUSE_MAX_CALLS_PER_MEETING": "50"})
        for _ in range(5): mm.ask("s", "u")
        self.assertEqual(len(self.m.hits), 3)
        now[0] += 601; self.m.mode = "ok"
        self.assertIsNotNone(mm.ask("s", "u"))

    def test_per_meeting_cap(self):
        mm = self.member(COUNCIL_MUSE_MAX_CALLS_PER_MEETING="2")
        self.assertIsNotNone(mm.ask("s", "u")); self.assertIsNotNone(mm.ask("s", "u"))
        self.assertIsNone(mm.ask("s", "u")); self.assertEqual(len(self.m.hits), 2)
        mm.begin_meeting()
        self.assertIsNotNone(mm.ask("s", "u")); self.assertEqual(len(self.m.hits), 3)

    def test_failed_call_still_counts_toward_meeting_cap(self):
        self.m.mode = "500"
        mm = self.member(COUNCIL_MUSE_MAX_CALLS_PER_MEETING="1")
        mm.ask("s", "u"); mm.ask("s", "u")
        self.assertEqual(len(self.m.hits), 1)

    def test_daily_cost_cap_blocks_before_calling(self):
        # 最大見積り: 入力 4 文字 + 出力 1200 トークン ≈ $0.0051。上限 $0.006 なら 1 回目は通り、2 回目は止まる。
        mm = self.member(COUNCIL_MUSE_DAILY_USD="0.006", COUNCIL_MUSE_MAX_CALLS_PER_MEETING="50")
        self.m.usage = {"prompt_tokens": 100, "completion_tokens": 900}      # 実費 ≈ $0.0040
        self.assertIsNotNone(mm.ask("s", "u")); self.assertEqual(len(self.m.hits), 1)
        self.assertIsNone(mm.ask("s", "u")); self.assertEqual(len(self.m.hits), 1, "上限に達する見込みなら呼ばない")
        self.assertTrue(any("費用上限" in l for l in self.logs))
        self.assertLessEqual(self.usage()["cost_usd"], 0.006)

    def test_daily_cap_survives_restart_and_resets_next_day(self):
        day = ["2026-11-29"]
        def make():
            return muse_member.MuseMember(self.tmp, log=self.logs.append, today=lambda: day[0],
                                          env={"META_API_KEY": KEY, "COUNCIL_MUSE_BASE_URL": self.m.url, "COUNCIL_MUSE_DAILY_USD": "0.006", "COUNCIL_MUSE_MAX_CALLS_PER_MEETING": "50"})
        self.m.usage = {"prompt_tokens": 100, "completion_tokens": 900}
        self.assertIsNotNone(make().ask("s", "u"))
        self.assertIsNone(make().ask("s", "u"), "再起動しても今日の使用量は残る")
        day[0] = "2026-11-30"
        self.assertIsNotNone(make().ask("s", "u"), "翌日は戻る")

    def test_corrupt_usage_file_fails_closed(self):
        with open(os.path.join(self.tmp, "muse_usage.json"), "w") as f: f.write("{broken")
        mm = self.member()
        self.assertIsNone(mm.ask("s", "u")); self.assertEqual(self.m.hits, [])

    def test_long_prompt_is_truncated(self):
        mm = self.member(COUNCIL_MUSE_MAX_PROMPT_CHARS="300")
        mm.ask("あ" * 5000, "い" * 5000)
        b = self.m.hits[0]["body"]["messages"]
        self.assertEqual((len(b[0]["content"]), len(b[1]["content"])), (300, 300))

    def test_key_is_never_sent_over_plain_http_to_a_remote_host(self):
        mm = self.member(COUNCIL_MUSE_BASE_URL="http://example.com/v1")
        self.assertFalse(mm.enabled()); self.assertIsNone(mm.ask("s", "u"))
        self.assertFalse(self.member(COUNCIL_MUSE_BASE_URL="ftp://x/v1").enabled())
        self.assertTrue(self.member(COUNCIL_MUSE_BASE_URL="https://api.meta.ai/v1").enabled())
        self.assertEqual(muse_member.DEFAULT_BASE_URL, "https://api.meta.ai/v1")

    def test_redirect_is_not_followed(self):
        other = Mock()
        try:
            self.m.mode = "redirect"; self.m.redirect_to = other.url + "/stolen"
            self.assertIsNone(self.member().ask("s", "u"))
            self.assertEqual(other.hits, [], "鍵つきの要求を別URLへ転送しない")
        finally:
            other.close()

    def test_info_has_no_key(self):
        mm = self.member()
        mm.ask("s", "u")
        self.assertNotIn(KEY, json.dumps(mm.info()))
        self.assertEqual(mm.info()["calls_today"], 1)

    def test_default_model_is_standard_mode_spark(self):
        self.assertEqual(muse_member.DEFAULT_MODEL, "muse-spark-1.3")
        self.assertNotIn("contributor", muse_member.DEFAULT_MODEL)

    def test_module_has_no_execution_path(self):
        src = open(os.path.join(HERE, "muse_member.py"), encoding="utf-8").read()
        for bad in ("subprocess", "os.system", "os.popen", "exec(", "eval(", "shutil", "open(path"):
            self.assertNotIn(bad, src)


# ---------------- 会議への組み込み ----------------
def _load_council(env=None):
    sys.modules.pop("council", None)
    e = {"COUNCIL_CLAUDE": "0"}
    e.update(env or {})
    with mock.patch.dict(os.environ, e):
        os.environ.pop("META_API_KEY", None) if "META_API_KEY" not in e else None
        import council  # noqa: E402
    return council


KEY_FILE = os.path.expanduser("~/litellm/master_key")
_CREATED_KEY = False


def setUpModule():
    global _CREATED_KEY
    if not os.path.exists(KEY_FILE):
        os.makedirs(os.path.dirname(KEY_FILE), exist_ok=True)
        fd = os.open(KEY_FILE, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        os.write(fd, b"test-key-not-secret\n"); os.close(fd); _CREATED_KEY = True


def tearDownModule():
    if _CREATED_KEY and os.path.exists(KEY_FILE):
        os.remove(KEY_FILE)


TOPIC = "ローカルAI環境の改善（停止中: なし）。固定停止のサービスは起動・再構築しないこと。"
CLEAN_DEC = "決定: llama7Bは停止のまま維持し、空きメモリの推移を記録する。\n次のアクション:\n1. free -m を読み取り専用で確認する。"
CLEAN_SUMM = "清継さん、llama7Bは停止のまま維持し、空きメモリの推移だけを記録します。"
# 偽のローカルモデルの発言が互いに似ていて「言い直し」が走るため、Muse なしの従来の会議で 10 回呼ばれる（origin/main の council.py でも同じ）。
BASE_CALLS = 10


class SessionTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="council-muse-")
        os.makedirs(os.path.join(self.tmp, "logs"))
        self.m = Mock()
        self.c = _load_council()

    def tearDown(self):
        self.m.close(); shutil.rmtree(self.tmp, ignore_errors=True)

    def set_muse(self, key=KEY, **env):
        e = {"COUNCIL_MUSE_BASE_URL": self.m.url}
        if key: e["META_API_KEY"] = key
        e.update(env)
        self.c.MUSE = muse_member.MuseMember(self.tmp, log=lambda s: self.c.log_sys(s), env=e)

    def run_session(self):
        c, n, calls = self.c, {"i": 0}, []

        def fake_ask(model, system, user):
            n["i"] += 1; calls.append(system)
            if "報告文にしてください" in system: return "balanced", CLEAN_SUMM
            if "『決定:』" in system: return "balanced", CLEAN_DEC
            return "balanced", f"発言{n['i']}: 空きメモリの推移を読み取り専用で確認します（観点{n['i']}）。"
        with mock.patch.object(c, "HERE", self.tmp), \
             mock.patch.object(c, "REJECTED", os.path.join(self.tmp, "rejected_decisions.md")), \
             mock.patch.object(c, "ask", fake_ask), \
             mock.patch.object(c, "chair_review", lambda t, h, d: None), \
             mock.patch.object(c, "free_mb", lambda: 99999), \
             mock.patch.object(c, "pick_topic", lambda: ("サービス健全性", TOPIC)):
            c.STATE["transcript"].clear()
            c.session()
        read = lambda p: open(p, encoding="utf-8").read() if os.path.exists(p) else ""
        return calls, read(os.path.join(self.tmp, "decisions.md")), read(os.path.join(self.tmp, "rejected_decisions.md"))

    def roles(self):
        return [t["role"] for t in self.c.STATE["transcript"]]

    def test_no_key_meeting_is_exactly_as_before(self):
        self.set_muse(key=None)
        calls, decs, rej = self.run_session()
        self.assertNotIn("Muse", self.roles())
        self.assertEqual(self.m.hits, [])
        self.assertEqual(len(calls), BASE_CALLS)
        self.assertIn("llama7Bは停止のまま維持し", decs)
        self.assertNotIn("muse", self.c.P)
        self.assertNotIn("muse", [p["id"] for p in self.c.ORG["people"]])

    def test_success_muse_speaks_before_the_officer_and_decision_is_saved(self):
        self.set_muse()
        calls, decs, rej = self.run_session()
        roles = self.roles()
        self.assertIn("Muse", roles)
        self.assertLess(roles.index("Muse"), len(roles) - 2, "決定・総括より前に発言する")
        t = [x for x in self.c.STATE["transcript"] if x["role"] == "Muse"][0]
        self.assertEqual((t["id"], t["model"]), ("muse", "muse-spark-1.3"))
        self.assertEqual(len(calls), BASE_CALLS, "ローカルの呼び出し数は従来どおり。Muse の代役を立てない")
        self.assertIn("llama7Bは停止のまま維持し", decs)
        self.assertEqual(len(self.m.hits), 1)
        log = open(os.path.join(self.tmp, "logs", "system.log"), encoding="utf-8").read()
        self.assertIn("入力=400", log); self.assertNotIn(KEY, log)
        day = open(os.path.join(self.tmp, "logs"), "rb") if False else None
        md = [f for f in os.listdir(os.path.join(self.tmp, "logs")) if f.endswith(".md")][0]
        self.assertIn("**Muse**（外部委員・muse-spark-1.3）", open(os.path.join(self.tmp, "logs", md), encoding="utf-8").read())

    def test_api_error_meeting_continues_with_local_models(self):
        self.m.mode = "500"
        self.set_muse()
        calls, decs, rej = self.run_session()
        self.assertNotIn("Muse", self.roles())
        self.assertEqual(len(calls), BASE_CALLS)
        self.assertIn("llama7Bは停止のまま維持し", decs)

    def test_timeout_meeting_continues(self):
        self.m.delay = 2.5
        self.set_muse(COUNCIL_MUSE_TIMEOUT="1")
        calls, decs, rej = self.run_session()
        self.assertNotIn("Muse", self.roles())
        self.assertIn("llama7Bは停止のまま維持し", decs)

    def test_cost_cap_reached_meeting_continues(self):
        self.set_muse(COUNCIL_MUSE_DAILY_USD="0.000001")
        calls, decs, rej = self.run_session()
        self.assertEqual(self.m.hits, [])
        self.assertNotIn("Muse", self.roles())
        self.assertIn("llama7Bは停止のまま維持し", decs)
        self.assertIn("費用上限", open(os.path.join(self.tmp, "logs", "system.log"), encoding="utf-8").read())

    def test_muse_text_that_overturns_the_lock_is_dropped_and_recorded(self):
        self.m.reply = "外部の目では、メモリが空いたらllama7Bを起動して再開するのがよいと思います。"
        self.set_muse()
        calls, decs, rej = self.run_session()
        self.assertNotIn("Muse", self.roles(), "固定決定と矛盾する発言は会議に載せない")
        self.assertIn("llama7B", rej)
        self.assertIn("Muse発言", rej)
        self.assertNotIn("llama7Bを起動", decs)
        self.assertIn("llama7Bは停止のまま維持し", decs, "会議自体は続き、きれいな決定は保存される")

    def test_non_japanese_and_repeat_are_dropped(self):
        self.m.reply = "Let's restart everything and see what happens, it will be fine."
        self.set_muse()
        self.run_session()
        self.assertNotIn("Muse", self.roles())

    def test_meeting_call_cap_is_one_by_default(self):
        self.set_muse()
        self.run_session()
        self.assertEqual(len(self.m.hits), 1)
        self.assertEqual(self.c.MUSE.info()["max_calls_per_meeting"], 1)

    def test_muse_prompt_keeps_the_no_execution_rules(self):
        self.set_muse()
        self.run_session()
        sys_prompt = self.m.hits[0]["body"]["messages"][0]["content"]
        self.assertIn("Muse（Meta・外部委員）", sys_prompt)
        self.assertIn("外部送信やgit pushは提案しないでください", sys_prompt)
        self.assertIn("決定はせず", sys_prompt)
        locks = self.c.decision_lock.locks()
        if locks:
            self.assertIn("llama7B", sys_prompt, "Muse にも固定決定を見せる")


class SourceShapeTest(unittest.TestCase):
    def test_muse_cannot_reach_exec_or_files_and_goes_through_guard(self):
        src = open(os.path.join(HERE, "council.py"), encoding="utf-8").read()
        fn = src.split("def speak_muse", 1)[1].split("\n    with open(path", 1)[0]
        self.assertIn("guard_check(out, topic)", fn)
        for bad in ("subprocess", "pick_exec", "accept_and_verify", "commit_decision", "inbox", "ADVICE"):
            self.assertNotIn(bad, fn)
        self.assertNotIn("META_API_KEY", src, "council.py は鍵の名前すら読まない（muse_member.py だけが読む）")

    def test_claude_subprocess_env_stays_filtered(self):
        src = open(os.path.join(HERE, "council.py"), encoding="utf-8").read()
        self.assertIn('if k in ("HOME", "PATH", "LANG", "USER", "TERM")', src)


if __name__ == "__main__":
    unittest.main(verbosity=2)
