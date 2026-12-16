/**
 * 筋トレ記録の設定画面に足す欄(2026-12-16)。
 * - 部位の表示: 上の部位ごと・下の部位ごとに、種目の選択に出すかを選ぶ(ユーザー決定)。
 * - 自分で足した種目: 直す・消す(記録がある種目は消せない)。
 * - 過去の記録の取り込み: 今のアプリ(筋トレMEMO)の記録を、Claude が作ったファイルから読み込む。
 */
import { useState } from "react";
import type { FeatureScreenProps } from "../../../core/web/feature-api";
import { hiddenMajorKey, type Catalog } from "../shared/catalog";
import { MAJOR_PARTS, partLabel, RECORD_METHODS, type Exercise } from "../shared/exercises";
import { ExerciseForm } from "./AddExerciseView";
import { sendCatalogChange, useCatalog } from "./catalog";
import { ImportPanel } from "./ImportPanel";

type ApiFetch = (path: string, init?: RequestInit) => Promise<Response>;

function PartVisibility({ apiFetch, catalog }: { apiFetch: ApiFetch; catalog: Catalog }) {
  const [error, setError] = useState<string | null>(null);
  const hidden = new Set(catalog.data.hidden);
  const toggle = async (key: string, show: boolean) => {
    const next = new Set(hidden);
    if (show) next.delete(key);
    else next.add(key);
    try {
      setError(null);
      await sendCatalogChange(apiFetch, "/hidden", { method: "PUT", body: JSON.stringify({ hidden: [...next] }) });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <section className="panel">
      <h3 className="settings-group">部位の表示(自分)</h3>
      <p className="note">チェックを外した部位は、種目の選択に出しません。記録は消えません。</p>
      {MAJOR_PARTS.map((m) => {
        const majorShown = !hidden.has(hiddenMajorKey(m.id));
        return (
          <div key={m.id} className="training-settings__major">
            <label className="training-settings__check">
              <input type="checkbox" checked={majorShown} onChange={(e) => void toggle(hiddenMajorKey(m.id), e.target.checked)} />
              {m.label}
            </label>
            {majorShown && (
              <div className="training-settings__subs">
                {catalog.subParts(m.id).map((p) => (
                  <label key={p.id} className="training-settings__check">
                    <input type="checkbox" checked={!hidden.has(p.id)} onChange={(e) => void toggle(p.id, e.target.checked)} />
                    {p.label || "部位全体の種目"}
                  </label>
                ))}
              </div>
            )}
          </div>
        );
      })}
      {error && <p className="message message--error">{error}</p>}
    </section>
  );
}

function CustomExercises({ apiFetch, catalog }: { apiFetch: ApiFetch; catalog: Catalog }) {
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const custom = catalog.exercises.filter((e): e is Exercise => !!e.custom);
  const remove = async (e: Exercise) => {
    if (!window.confirm(`「${e.name}」を消しますか?`)) return;
    try {
      setError(null);
      await sendCatalogChange(apiFetch, `/exercises/${e.id}`, { method: "DELETE" });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };
  return (
    <section className="panel">
      <h3 className="settings-group">自分で足した種目</h3>
      {custom.length === 0 ? (
        <p className="note">まだありません。種目の選択の「＋ 種目を追加」から足せます。</p>
      ) : (
        <ul className="training-settings__custom">
          {custom.map((e) =>
            editing === e.id ? (
              <li key={e.id}>
                <ExerciseForm apiFetch={apiFetch} catalog={catalog} exercise={e} onSaved={() => setEditing(null)} onCancel={() => setEditing(null)} />
              </li>
            ) : (
              <li key={e.id}>
                <span>
                  {e.name}
                  <small>
                    {partLabel(e.part)}・{RECORD_METHODS[e.method].label}
                  </small>
                </span>
                <span>
                  <button type="button" className="button--secondary button--small" onClick={() => setEditing(e.id)}>
                    直す
                  </button>{" "}
                  <button type="button" className="button--secondary button--small" onClick={() => void remove(e)}>
                    消す
                  </button>
                </span>
              </li>
            ),
          )}
        </ul>
      )}
      {error && <p className="message message--error">{error}</p>}
    </section>
  );
}

export function SettingsPanel({ apiFetch }: FeatureScreenProps) {
  const { catalog, error } = useCatalog(apiFetch);
  if (!catalog) return error ? <p className="message message--error">{error}</p> : null;
  return (
    <>
      <PartVisibility apiFetch={apiFetch} catalog={catalog} />
      <CustomExercises apiFetch={apiFetch} catalog={catalog} />
      <ImportPanel apiFetch={apiFetch} catalog={catalog} />
    </>
  );
}
