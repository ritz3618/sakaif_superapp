/**
 * スーパーアプリの設定画面。
 * 上から: この端末と通知 / 宣言された設定(共通・機能ごと)/ ホームの並び順・アイコン / iPhone のウィジェット / 定期実行。
 */
import { useEffect, useRef, useState } from "react";
import { consecutiveTaps, DEVELOPER_PATH, DEVELOPER_TAP_COUNT, type DeveloperState } from "../../shared/developer";
import type { FeatureMeta } from "../../shared/feature";
import { apiJson } from "../api";
import { Header, HOME_BACK } from "../Header";
import { Link } from "../router";
import { DevicePanel } from "./DevicePanel";
import { SettingsSections } from "./SettingsSections";
import { StatusPanel } from "./StatusPanel";

/**
 * 開発者向けのボタン。ふだんは出さず、見出しの「設定」を続けて10回押すと出す(2026-12-02 ユーザー決定)。
 * 一度出したら、本人ごとにサーバーに保存し、そのあとはずっと出す。
 */
function useDeveloperButton(): { enabled: boolean; onTitleTap: () => void; message: string | null } {
  const [enabled, setEnabled] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const taps = useRef<number[]>([]);
  useEffect(() => {
    apiJson<DeveloperState>("/api/core/developer")
      .then((r) => setEnabled(r.enabled))
      .catch(() => undefined);
  }, []);
  const onTitleTap = () => {
    if (enabled) return;
    taps.current = [...taps.current, Date.now()].slice(-DEVELOPER_TAP_COUNT);
    if (consecutiveTaps(taps.current) < DEVELOPER_TAP_COUNT) return;
    taps.current = [];
    apiJson<DeveloperState>("/api/core/developer", { method: "PUT", body: JSON.stringify({ enabled: true }) })
      .then((r) => {
        setEnabled(r.enabled);
        setMessage("右上に「開発者向け」のボタンを出しました。");
      })
      .catch(() => setMessage("開発者向けのボタンを出せませんでした。もう一度試してください。"));
  };
  return { enabled, onTitleTap, message };
}

export function SettingsPage({ appName, features }: { appName: string; features: readonly FeatureMeta[] }) {
  const developer = useDeveloperButton();
  return (
    <div className="page">
      <Header
        title="設定"
        back={HOME_BACK}
        onTitleTap={developer.onTitleTap}
        rightLink={developer.enabled ? { label: "開発者向け", href: DEVELOPER_PATH } : undefined}
      />
      <main className="settings">
        {developer.message && <p className="message">{developer.message}</p>}
        <DevicePanel appName={appName} features={features} />
        <SettingsSections />
        <section className="panel">
          <h2>ホーム</h2>
          <ul className="link-list">
            <li>
              <Link href="/settings/order/">ホームの並び順</Link>
              <span className="note">カードの順番を、自分用に並べ替えます。</span>
            </li>
            <li>
              <Link href="/settings/icons/">アイコン</Link>
              <span className="note">本体と各機能のアイコンに、好きな画像を使えます。</span>
            </li>
          </ul>
        </section>
        <section className="panel">
          <h2>iPhone</h2>
          <ul className="link-list">
            <li>
              <Link href="/settings/widget/">ウィジェット</Link>
              <span className="note">ホーム画面とロック画面に、授乳・おむつ・気圧などを出します(Scriptable を使います)。</span>
            </li>
          </ul>
        </section>
        <StatusPanel />
      </main>
    </div>
  );
}
