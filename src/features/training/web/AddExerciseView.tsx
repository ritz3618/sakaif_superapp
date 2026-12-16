/**
 * 種目を足す(2026-12-16。ユーザー決定。今のアプリの「部位・種目を追加」と同じ形)。
 * 1. 上の部位を6つから選ぶ
 * 2. 下の部位を候補から選ぶか、新しく入れる
 * 3. 種目名を入れる
 * 4. 記録の仕方を選ぶ(自重の種目は、体重の係数も)
 * 足した種目は本人だけのもの。登録したら、その日の、その種目の画面を開く。
 * 設定画面からは、足した種目を直すときにも使う(exercise を渡す)。
 */
import { useState } from "react";
import { navigate } from "../../../core/web/feature-api";
import type { Catalog } from "../shared/catalog";
import {
  CUSTOM_NAME_MAX,
  CUSTOM_PART_LABEL_MAX,
  customPartKey,
  MAJOR_PARTS,
  parsePartKey,
  RECORD_METHODS,
  type Exercise,
  type MajorPartId,
  type RecordMethod,
} from "../shared/exercises";
import { sendCatalogChange, useCatalog } from "./catalog";
import { subPartOptionLabel } from "./PartSelect";

type ApiFetch = (path: string, init?: RequestInit) => Promise<Response>;

const NEW_PART = "__new__";

export function ExerciseForm({
  apiFetch,
  catalog,
  exercise,
  onSaved,
  onCancel,
}: {
  apiFetch: ApiFetch;
  catalog: Catalog;
  /** 直すときの種目(本人が足したもの) */
  exercise?: Exercise;
  onSaved(id: string): void;
  onCancel?(): void;
}) {
  const initialPart = exercise ? parsePartKey(exercise.part) : null;
  const [major, setMajor] = useState<MajorPartId>(initialPart?.major ?? "chest");
  const [part, setPart] = useState<string>(initialPart?.id ?? "chest");
  const [newPart, setNewPart] = useState("");
  const [name, setName] = useState(exercise?.name ?? "");
  const [method, setMethod] = useState<RecordMethod>(exercise?.method ?? "weight");
  const [factor, setFactor] = useState(String(exercise?.bodyFactor ?? 1));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const subs = catalog.subParts(major);
  const majorText = MAJOR_PARTS.find((m) => m.id === major)!.label;
  const bodyweight = method === "bodyweight" || method === "bodyweight_unilateral";

  const chooseMajor = (m: MajorPartId) => {
    setMajor(m);
    setPart(m);
  };

  const submit = async () => {
    const partKey = part === NEW_PART ? customPartKey(major, newPart.trim()) : part;
    if (!parsePartKey(partKey)) return setError("下の部位の名前を入れてください");
    if (!name.trim()) return setError("種目名を入れてください");
    const payload: Record<string, unknown> = { name: name.trim(), part: partKey };
    if (!exercise || exercise.method !== method || (bodyweight && Number(factor) !== exercise.bodyFactor)) {
      payload.method = method;
      payload.bodyFactor = bodyweight ? Number(factor) : null;
    }
    try {
      setBusy(true);
      setError(null);
      const result = exercise
        ? await sendCatalogChange(apiFetch, `/exercises/${exercise.id}`, { method: "PATCH", body: JSON.stringify(payload) })
        : await sendCatalogChange(apiFetch, "/exercises", { method: "POST", body: JSON.stringify(payload) });
      onSaved(result.id ?? exercise?.id ?? "");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="training-form"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div>
        <p className="training-form__label">部位</p>
        <div className="training-majors" role="group" aria-label="部位">
          {MAJOR_PARTS.map((m) => (
            <button key={m.id} type="button" aria-pressed={m.id === major} onClick={() => chooseMajor(m.id)}>
              {m.label}
            </button>
          ))}
        </div>
      </div>
      <label>
        下の部位
        <select value={part} onChange={(e) => setPart(e.target.value)}>
          {subs.map((p) => (
            <option key={p.id} value={p.id}>
              {subPartOptionLabel(p, majorText)}
            </option>
          ))}
          <option value={NEW_PART}>新しく入れる…</option>
        </select>
      </label>
      {part === NEW_PART && (
        <label>
          新しい下の部位の名前
          <input type="text" value={newPart} maxLength={CUSTOM_PART_LABEL_MAX} placeholder="例: 内もも" onChange={(e) => setNewPart(e.target.value)} />
        </label>
      )}
      <label>
        種目名
        <input type="text" value={name} maxLength={CUSTOM_NAME_MAX} placeholder="例: アダクション(マシン)" onChange={(e) => setName(e.target.value)} />
      </label>
      <fieldset className="training-form__methods">
        <legend className="training-form__label">記録の仕方</legend>
        {(Object.keys(RECORD_METHODS) as RecordMethod[]).map((m) => (
          <label key={m}>
            <input type="radio" name="method" value={m} checked={method === m} onChange={() => setMethod(m)} />
            <span>
              {RECORD_METHODS[m].label}
              <small>{RECORD_METHODS[m].description}</small>
            </span>
          </label>
        ))}
      </fieldset>
      {bodyweight && (
        <label>
          体重の係数(体重のうち持ち上げる割合。懸垂は 0.95、腕立て伏せは 0.65)
          <input inputMode="decimal" value={factor} onChange={(e) => setFactor(e.target.value)} />
        </label>
      )}
      {exercise && <p className="note">記録がある種目は、記録の仕方と体重の係数を変えられません(負荷量の計算が変わるため)。</p>}
      {error && <p className="message message--error">{error}</p>}
      <button type="submit" className="training-addset" disabled={busy}>
        {exercise ? "直す" : "登録"}
      </button>
      {onCancel && (
        <button type="button" className="button--secondary" onClick={onCancel}>
          やめる
        </button>
      )}
    </form>
  );
}

export function AddExerciseView({ apiFetch, featureId, date }: { apiFetch: ApiFetch; featureId: string; date: string }) {
  const { catalog, error } = useCatalog(apiFetch);
  if (!catalog) return error ? <p className="message message--error">{error}</p> : <p className="message">読み込み中…</p>;
  return (
    <div className="training-screen">
      <h2 className="training-title">種目を追加</h2>
      <ExerciseForm apiFetch={apiFetch} catalog={catalog} onSaved={(id) => navigate(`/${featureId}/day/${date}/ex/${id}/`)} />
    </div>
  );
}
