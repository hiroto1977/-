/**
 * ホームの「自分の事業の道具箱」(2026-12-16)。
 *
 * 事業の型と条件を選ぶと、既に在る画面を「事業でやること」の言葉で段ごとに束ねて出す。
 * 道具を押すと、その画面の面・書類まで 1 度で開く (`navigateTo` の 1 つの入口)。
 * 道具の一覧と選び方の規則は `data/businessKit.ts`、保存は `data/businessKitStore.ts` が持つ
 * (ここは描くだけ —— 判定を画面に書かない)。
 *
 * ホームを長くしないために、道具の一覧は畳める (型を 1 つも選んでいない間は閉じておく)。
 */
import { useState } from 'react';
import { navigateTo } from '../navigate';
import {
  KIT_STAGES,
  KIT_TOOLS,
  KIT_TYPES,
  kitByStage,
  kitTools,
  toggleKitTool,
  toggleKitType,
  type KitSettings,
  type KitTool,
} from '../data/businessKit';
import { loadKitSettings, saveKitSettings } from '../data/businessKitStore';

function openTool(t: KitTool): void {
  if (t.view === undefined && t.doc === undefined) navigateTo(t.screen);
  else navigateTo(t.screen, { ...(t.view !== undefined ? { view: t.view } : {}), ...(t.doc !== undefined ? { doc: t.doc } : {}) });
}

export function BusinessKitPanel() {
  const [loaded] = useState(loadKitSettings);
  const [settings, setSettings] = useState<KitSettings>(loaded.settings);
  const [saveError, setSaveError] = useState<string | null>(null);
  // 型を選んである人には道具の一覧を開いて出す (それが入口になる)。選んでいない人には型の選択だけを見せる。
  const [listOpen, setListOpen] = useState(loaded.settings.types.length > 0);

  // 保存できなくても、選んだ内容は画面に残す (保存できなかったことを言う)。
  const apply = (next: KitSettings): void => {
    const saved = saveKitSettings(next);
    setSaveError(saved.ok ? null : saved.message);
    setSettings(next);
  };

  const stages = kitByStage(settings);
  const mine = kitTools(settings);
  const mineKeys = new Set(mine.map((t) => t.key));

  return (
    <section className="home-kit" aria-label="自分の事業の道具箱" data-home-kit={mine.length}>
      <h3 className="home-start-title">自分の事業の道具箱</h3>
      <p className="home-start-lead">
        事業の型と条件を選ぶと、使う画面を仕事の流れの順にまとめます (いくつでも選べます)。どの事業にも要る道具は最初から入っています。
        選んだ内容はこの端末にだけ残し、送信しません。
      </p>
      <div role="group" aria-label="事業の型と条件" className="home-jump-row" data-kit-types>
        {KIT_TYPES.map((t) => {
          const on = settings.types.includes(t.key);
          return (
            <button
              key={t.key}
              type="button"
              className="chip"
              aria-pressed={on}
              data-kit-type={t.key}
              onClick={() => {
                apply(toggleKitType(settings, t.key));
                setListOpen(true);
              }}
            >
              <span aria-hidden="true">{t.icon}</span>
              {t.label}
            </button>
          );
        })}
      </div>
      {loaded.note !== null && (
        <p role="alert" className="home-jump-hint" data-kit-unreadable>
          保存していた選択を読み出せませんでした: {loaded.note}
        </p>
      )}
      {saveError !== null && (
        <p role="alert" className="home-jump-hint" data-kit-save-error>
          選択をこの端末に残せませんでした (画面には残っています): {saveError}
        </p>
      )}
      <details className="home-kit-list" data-kit-list open={listOpen} onToggle={(e) => {
          // 中の「道具を足す・外す」の開閉は、外側の開閉に数えない。
          if (e.target === e.currentTarget) setListOpen(e.currentTarget.open);
        }}>
        <summary>使う道具を見る（{mine.length} 個）</summary>
        <div className="home-jump">
          {stages.map(({ stage, tools }) => (
            <div key={stage.key} className="home-jump-row" data-kit-stage={stage.key}>
              <span className="home-jump-title">{stage.label}</span>
              {tools.map((t) => (
                <button key={t.key} type="button" className="chip" data-kit-tool={t.key} onClick={() => openTool(t)}>
                  {t.label}
                </button>
              ))}
            </div>
          ))}
        </div>
        <details className="home-kit-edit" data-kit-edit>
          <summary>道具を足す・外す（全 {KIT_TOOLS.length} 個）</summary>
          <p className="home-jump-hint">一覧に無い事業でも、ここで要る道具に印を付ければ自分の道具箱になります。</p>
          {KIT_STAGES.map((stage) => (
            <fieldset key={stage.key} className="home-kit-fieldset">
              <legend>{stage.label}</legend>
              {KIT_TOOLS.filter((t) => t.stage === stage.key).map((t) => (
                <label key={t.key} className="home-kit-check">
                  <input type="checkbox" data-kit-check={t.key} checked={mineKeys.has(t.key)} onChange={() => apply(toggleKitTool(settings, t.key))} />
                  {t.label}
                </label>
              ))}
            </fieldset>
          ))}
        </details>
      </details>
    </section>
  );
}
