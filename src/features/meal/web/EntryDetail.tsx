/**
 * 記録の詳細(/<機能ID>/entry/<id>/。13-3)。
 * 食べた量の変更、食べた時間の変更(日付・食事区分・時刻)、備考、出典のリンク、削除・更新。
 */
import { useEffect, useState } from "react";
import { navigate, type FeatureScreenProps } from "../../../core/web/feature-api";
import { SLOTS } from "../shared/nutrition";
import type { DayState, EntryDetail as Detail, SlotId } from "../shared/types";
import { dayHref } from "./DayView";
import { baseText, errorText, KIND_LABELS, shortDate } from "./format";
import { RatioPicker } from "./RatioPicker";
import { SourceNote } from "./SourceNote";

export function EntryDetail({
  apiFetch,
  featureId,
  entryId,
  onChanged,
}: Pick<FeatureScreenProps, "apiFetch"> & { featureId: string; entryId: number; onChanged(state: DayState): void }) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [ratio, setRatio] = useState(100);
  const [date, setDate] = useState("");
  const [slot, setSlot] = useState<SlotId>("breakfast");
  const [time, setTime] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void (async () => {
      try {
        const response = await apiFetch(`/entries/${entryId}`);
        const d = (await response.json()) as Detail;
        setDetail(d);
        setRatio(d.ratio);
        setDate(d.date);
        setSlot(d.slot);
        setTime(d.time ?? "");
        setNote(d.note ?? "");
      } catch (e) {
        setError(errorText(e));
      }
    })();
  }, [apiFetch, entryId]);

  if (!detail) return error ? <p className="message message--error">{error}</p> : <p className="message">読み込み中…</p>;
  const back = dayHref(featureId, detail.date, detail.personId);

  const send = async (init: RequestInit) => {
    setBusy(true);
    try {
      const response = await apiFetch(`/entries/${entryId}`, init);
      const state = (await response.json()) as DayState;
      onChanged(state);
      navigate(dayHref(featureId, state.date, state.personId));
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };

  return (
    <div className="meal-screen">
      <button type="button" className="button--secondary button--small meal-back" onClick={() => navigate(back)}>
        ‹ もどる
      </button>
      <section className="panel">
        <h2 className="meal-detail__name">{detail.name}</h2>
        <p className="note">
          {baseText({ baseLabel: detail.baseLabel, baseGrams: detail.food?.baseGrams ?? null })} あたり ・{" "}
          {detail.food ? KIND_LABELS[detail.food.kind] : "食品"}
        </p>
        {detail.food && <SourceNote food={detail.food} />}

        <h3 className="meal-label">食べた量を変更</h3>
        <RatioPicker value={ratio} base={detail.base} onChange={setRatio} />

        <h3 className="meal-label">食べた時間を変更</h3>
        <div className="meal-field-row">
          <label className="meal-field">
            <span>日付</span>
            <input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
          </label>
          <label className="meal-field">
            <span>時刻(任意)</span>
            <input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
          </label>
        </div>
        <label className="meal-field">
          <span>食事区分</span>
          <select value={slot} onChange={(e) => setSlot(e.target.value as SlotId)}>
            {SLOTS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>

        <label className="meal-field">
          <span>備考</span>
          <textarea className="meal-note" value={note} maxLength={200} rows={2} onChange={(e) => setNote(e.target.value)} />
        </label>

        {error && <p className="message message--error">{error}</p>}
        <div className="buttons">
          <button
            type="button"
            disabled={busy}
            onClick={() => void send({ method: "PATCH", body: JSON.stringify({ ratio, date, slot, time: time || null, note }) })}
          >
            更新
          </button>
          <button
            type="button"
            className="button--secondary meal-danger"
            disabled={busy}
            onClick={() => {
              if (window.confirm(`${shortDate(detail.date)}の「${detail.name}」の記録を消しますか?`)) void send({ method: "DELETE" });
            }}
          >
            削除
          </button>
        </div>
      </section>
    </div>
  );
}
