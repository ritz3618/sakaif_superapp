/**
 * 機能をホーム画面に追加する手順の案内(core/shared/add-to-home)。機能のトップの上に出す。
 * ブラウザ(Safari)で開いているときは、共有ボタン → ホーム画面に追加 の手順。
 * ホーム画面のアイコンから開いているときは共有ボタンが無いので、アドレスをコピーして Safari で開く手順。
 * 絵は自前の線画(他社の画像は使わない)。
 */
import { useState } from "react";
import { addToHomeGuidePath } from "../shared/add-to-home";
import { APP_INFO } from "../shared/app";
import type { FeatureMeta } from "../shared/feature";
import { isStandalone } from "./device";

/** 共有ボタンの形(四角から上向きの矢印) */
function ShareIcon() {
  return (
    <svg className="add-home__icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M8 9H6.5A1.5 1.5 0 0 0 5 10.5v9A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5v-9A1.5 1.5 0 0 0 17.5 9H16" />
      <path d="M12 3v12M8.5 6.5 12 3l3.5 3.5" />
    </svg>
  );
}

/** 「ホーム画面に追加」の形(角の丸い四角に +) */
function AddIcon() {
  return (
    <svg className="add-home__icon" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="4" y="4" width="16" height="16" rx="4" />
      <path d="M12 8.5v7M8.5 12h7" />
    </svg>
  );
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function AddToHomeGuide({ feature, onClose }: { feature: FeatureMeta; onClose: () => void }) {
  const [copied, setCopied] = useState<string | null>(null);
  const standalone = isStandalone();
  const shortName = feature.shortName ?? feature.name;
  const url = `${window.location.origin}${addToHomeGuidePath(feature.id)}`;

  return (
    <section className="panel add-home" aria-label="ホーム画面に追加する手順">
      <h2>「{feature.name}」をホーム画面に追加</h2>
      {standalone ? (
        <>
          <p className="note">
            ホーム画面のアイコンから開いているときは、ここからは追加できません。Safari で開いて追加します。
          </p>
          <ol className="add-home__steps">
            <li>
              下の <strong>アドレスをコピー</strong> を押します。
              <div className="buttons">
                <button
                  type="button"
                  onClick={async () =>
                    setCopied((await copyText(url)) ? "コピーしました" : "コピーできませんでした。下のアドレスを長押しで選んでコピーしてください")
                  }
                >
                  アドレスをコピー
                </button>
              </div>
              {copied && <p className="message">{copied}</p>}
              <p className="note add-home__url">{url}</p>
            </li>
            <li>
              Safari を開き、アドレス欄に貼り付けて開きます。ログインを求められたら、メールに届くコードでログインします。
            </li>
            <li>開いた画面に、追加の手順が出ます。</li>
          </ol>
        </>
      ) : (
        <>
          <p className="note">
            この画面を開いたまま、次の順に操作します。「{feature.name}」だけのアイコンがホーム画面にでき、押すとこの画面から始まります。
          </p>
          <ol className="add-home__steps">
            <li>
              <span className="add-home__label">
                共有ボタン
                <ShareIcon />
              </span>
              を押します。画面の下か上にあり、見当たらないときは「…」のボタンの中にあります。
            </li>
            <li>
              <span className="add-home__label">
                ホーム画面に追加
                <AddIcon />
              </span>
              を選びます。一覧に無いときは、一覧を下に動かします。
            </li>
            <li>
              名前が「{shortName}」になっているのを確かめて、<strong>追加</strong> を押します。
            </li>
          </ol>
          <p className="note">
            アイコンの画像を変えたいときは、追加する前に、設定の「アイコン」で登録します(追加したあとに変えても、ホーム画面のアイコンは変わりません)。
          </p>
          <p className="note">
            通知は、{APP_INFO.name}本体のアイコンから有効にします(機能のアイコンからは有効にできません)。
          </p>
        </>
      )}
      <div className="buttons">
        <button type="button" className="button--secondary" onClick={onClose}>
          閉じる
        </button>
      </div>
    </section>
  );
}
