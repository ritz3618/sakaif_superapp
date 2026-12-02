/**
 * 開発者向け設定の画面(/settings/developer/)。設定画面の見出しを続けて10回押すと、設定画面の右上にボタンが出る。
 * 項目は core/shared/developer.ts の DEVELOPER_OPTIONS に足すと、ここに並ぶ。
 */
import { useEffect, useState } from "react";
import { DEVELOPER_OPTIONS, type DeveloperState } from "../../shared/developer";
import { apiJson } from "../api";
import { Header } from "../Header";
import { navigate } from "../router";
import { errorMessage } from "./common";

export function DeveloperPage() {
  const [state, setState] = useState<DeveloperState | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    apiJson<DeveloperState>("/api/core/developer")
      .then(setState)
      .catch((e: unknown) => setMessage(errorMessage(e)));
  }, []);

  const save = async (body: Partial<DeveloperState>, done: string) => {
    setBusy(true);
    try {
      const r = await apiJson<DeveloperState>("/api/core/developer", { method: "PUT", body: JSON.stringify(body) });
      setState(r);
      setMessage(done);
      return r;
    } catch (error) {
      setMessage(errorMessage(error));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const groups = [...new Set(DEVELOPER_OPTIONS.map((d) => d.group))];
  return (
    <div className="page">
      <Header title="開発者向け" showHome />
      <main className="settings">
        <p className="note">見た目の確認など、ふだんは使わない設定です。ここでの設定は、自分にだけ効きます。</p>
        {message && <p className="message">{message}</p>}
        {groups.map((group) => (
          <section className="panel" key={group}>
            <h2>{group}</h2>
            {DEVELOPER_OPTIONS.filter((d) => d.group === group).map((def) => (
              <div className="setting" key={def.key}>
                <div className="setting__head">
                  <span className="setting__label">{def.label}</span>
                  <label className="switch">
                    <input
                      type="checkbox"
                      checked={state?.options[def.key] === true}
                      disabled={busy || !state}
                      onChange={(e) =>
                        void save(
                          { options: { [def.key]: e.target.checked } },
                          `${e.target.checked ? "オン" : "オフ"}にしました。ウィジェットは、次の更新(置き直すとすぐ)から変わります。`,
                        )
                      }
                    />
                    <span className="switch__track" aria-hidden="true" />
                    <span className="visually-hidden">{def.label}</span>
                  </label>
                </div>
                <p className="note">{def.description}</p>
              </div>
            ))}
          </section>
        ))}
        <section className="panel">
          <h2>このボタン</h2>
          <p className="note">設定画面の右上の「開発者向け」を隠します。もう一度出すときは、設定画面の見出しの「設定」を続けて10回押します。</p>
          <div className="buttons">
            <button
              type="button"
              className="button--secondary"
              disabled={busy || !state}
              onClick={async () => {
                if (await save({ enabled: false }, "隠しました。")) navigate("/settings/");
              }}
            >
              開発者向けのボタンを隠す
            </button>
          </div>
        </section>
      </main>
    </div>
  );
}
