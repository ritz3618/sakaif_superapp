/**
 * 筋トレ記録の設定画面に足す欄(2026-12-16)。
 * - 下の部位で区切る: 上の部位ごとに、種目の選択を下の部位で区切って出すかを選ぶ(ユーザー決定。PR #84 の「部位の表示」から変えた)。
 * - 自分で足した種目: 直す・消す(記録がある種目は消せない)。
 * - 過去の記録の取り込み: 今のアプリ(筋トレMEMO)の記録を、Claude が作ったファイルから読み込む。
 */
import { useState } from "react";
import type { FeatureScreenProps } from "../../../core/web/feature-api";
import { ALL_MAJORS, type Catalog } from "../shared/catalog";
import { MAJOR_PARTS, partLabel, RECORD_METHODS, type Exercise, type MajorPartId } from "../shared/exercises";
import { ExerciseForm } from "./AddExerciseView";
import { sendCatalogChange, useCatalog } from "./catalog";
import { ImportPanel } from "./ImportPanel";

type ApiFetch = (path: string, init?: RequestInit) => Promise<Response>;

/**
 * 種目の選択で、上の部位ごとに下の部位(上部・中部・下部 など)で区切って出すか(2026-12-16 ユーザー決定)。
 * 種目はいつもすべて出し、下の部位の札も付ける。
 */
function PartGrouping({ apiFetch, catalog }: { apiFetch: ApiFetch; catalog: Catalog }) {
  const [error, setError] = useState<string | null>(null);
  // 送っている間は押せなくする(続けて押すと、前の変更の入る前の一覧から送ってしまうため)
  const [busy, setBusy] = useState(false);
  const toggle = async (major: MajorPartId, on: boolean) => {
    const next = ALL_MAJORS.filter((m) => (m === major ? on : catalog.isGrouped(m)));
    setBusy(true);
    try {
      setError(null);
      await sendCatalogChange(apiFetch, "/grouped", { method: "PUT", body: JSON.stringify({ grouped: next }) });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="panel">
      <h3 className="settings-group">下の部位で区切る(自分)</h3>
      <p className="note">チェックした部位は、種目の選択で「上部」「中部」のような下の部位ごとに区切って出します。種目と札は、どちらでもすべて出ます。</p>
      <div className="training-settings__subs training-settings__subs--flat">
        {MAJOR_PARTS.map((m) => (
          <label key={m.id} className="training-settings__check">
            <input type="checkbox" checked={catalog.isGrouped(m.id)} disabled={busy} onChange={(e) => void toggle(m.id, e.target.checked)} />
            {m.label}
          </label>
        ))}
      </div>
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
      <PartGrouping apiFetch={apiFetch} catalog={catalog} />
      <CustomExercises apiFetch={apiFetch} catalog={catalog} />
      <ImportPanel apiFetch={apiFetch} catalog={catalog} />
    </>
  );
}
