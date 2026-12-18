/**
 * 記録の詳細「メニューの栄養素」(/<機能ID>/entry/<id>/。カロミルの記録の詳細に合わせる。13-3)。
 * 上から: ブランド・名前・栄養素 → 食べた量を変更 → 食べた時間を変更(日付と食事区分のボタン、「10時頃」)
 * → 食べた人を変更(家族が2人以上のとき。間違えて自分に記録したときなど。2026-12-15 ユーザー要望)
 * → ほかの人にコピー(画面の量・日時・区分・備考のまま、選んだ人に写す。この画面に残る。2026-12-18 ユーザー要望)→ 備考 → 出典 → 削除する・更新する。
 * 食べた人を変えて更新したら、移した先の人の1日の画面へ戻る。
 * 左上の × で、変えずに1日の画面へ戻る。戻るときは、その記録の食事区分のところまで送る(2026-12-13 ユーザー指定)。
 * 削除する・更新するのボタンは、画面の下に付けておく(下までスクロールしなくても押せる。2026-12-13 ユーザー指定)。
 */
import { useEffect, useState } from "react";
import { navigate, useBackLink, type FeatureScreenProps } from "../../../core/web/feature-api";
import { scale, SLOTS, slotLabel } from "../shared/nutrition";
import type { DayState, EntryDetail as Detail, SlotId } from "../shared/types";
import { dayHref, EstimateMark } from "./DayView";
import { baseText, dayTitle, errorText, grams, kcal, nowTime, shortDate, timeLabel } from "./format";
import { RatioPicker } from "./RatioPicker";
import { SourceNote } from "./SourceNote";

const HOURS = Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, "0")}:00`);

/** 今日の日付(日本時間) */
function todayJst(): string {
  return new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);
}

export function NutrientRows({ value }: { value: { kcal: number; protein: number; fat: number; carbs: number } }) {
  return (
    <dl className="meal-nutrients">
      <div>
        <dt>カロリー</dt>
        <dd>{kcal(value.kcal)} kcal</dd>
      </div>
      <div>
        <dt>たんぱく質</dt>
        <dd>{grams(value.protein)} g</dd>
      </div>
      <div>
        <dt>脂質</dt>
        <dd>{grams(value.fat)} g</dd>
      </div>
      <div>
        <dt>炭水化物</dt>
        <dd>{grams(value.carbs)} g</dd>
      </div>
    </dl>
  );
}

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
  const [personId, setPersonId] = useState(0);
  // ほかの人にコピー: 写す先と、写したあとの知らせ
  const [copyTo, setCopyTo] = useState<ReadonlySet<number>>(new Set());
  const [copied, setCopied] = useState<string | null>(null);
  const [editWhen, setEditWhen] = useState(false);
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
        setPersonId(d.personId);
      } catch (e) {
        setError(errorText(e));
      }
    })();
  }, [apiFetch, entryId]);

  // 左上の戻るボタンは、この記録の日の画面へ(読み込むまでは機能のトップ)
  useBackLink(detail ? { href: dayHref(featureId, detail.date, detail.personId, detail.slot) } : null);
  if (!detail) return error ? <p className="message message--error">{error}</p> : <p className="message">読み込み中…</p>;
  const back = dayHref(featureId, detail.date, detail.personId, detail.slot);
  const food = detail.food;
  // 記録の名前は「名前(ブランド)」の写し。ブランドは食品から出す
  const brand = food?.brand ?? null;
  const name = brand && detail.name.endsWith(`(${brand})`) ? detail.name.slice(0, -(brand.length + 2)) : detail.name;
  const hours = time && !HOURS.includes(time) ? [...HOURS, time].sort() : HOURS;

  // 戻る先の食事区分: 更新したら、直したあとの区分(削除したら、もとの区分)
  const send = async (init: RequestInit, nextSlot: SlotId) => {
    setBusy(true);
    try {
      const response = await apiFetch(`/entries/${entryId}`, init);
      const state = (await response.json()) as DayState;
      onChanged(state);
      navigate(dayHref(featureId, state.date, state.personId, nextSlot));
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };

  const copy = async () => {
    setBusy(true);
    setError(null);
    try {
      const personIds = detail.people.filter((p) => copyTo.has(p.id)).map((p) => p.id);
      await apiFetch("/entries/copy", {
        method: "POST",
        body: JSON.stringify({ entryIds: [entryId], personIds, date, slot, time: time || null, ratio, note }),
      });
      const names = detail.people.filter((p) => copyTo.has(p.id)).map((p) => p.name);
      setCopied(`${names.join("・")}の${shortDate(date)}・${slotLabel(slot)}にコピーしました。`);
      setCopyTo(new Set());
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="meal-screen">
      <div className="meal-sheet-head">
        <button type="button" className="meal-close" aria-label="閉じる" onClick={() => navigate(back)}>
          ×
        </button>
        <h2>メニューの栄養素</h2>
      </div>
      <section className="panel meal-menu">
        {brand && <p className="meal-menu__brand">{brand}</p>}
        <h3 className="meal-menu__name">
          {name}
          <EstimateMark entry={detail} />
        </h3>
        <p className="meal-menu__base">
          {baseText({ baseLabel: detail.baseLabel, baseGrams: food?.baseGrams ?? null })} × {ratio}%
        </p>
        <NutrientRows value={scale(detail.base, ratio)} />
      </section>

      <section className="panel">
        <h3 className="meal-label">食べた量を変更</h3>
        <RatioPicker
          value={ratio}
          base={detail.base}
          baseGrams={food && food.baseLabel === detail.baseLabel ? food.baseGrams : null}
          baseLabel={detail.baseLabel}
          onChange={setRatio}
        />
      </section>

      <section className="panel">
        <h3 className="meal-label">食べた時間を変更</h3>
        <div className="meal-when">
          <button type="button" className="meal-when__button" aria-expanded={editWhen} onClick={() => setEditWhen(!editWhen)}>
            {dayTitle(date, todayJst())}, {slotLabel(slot)}
          </button>
          <select className="meal-when__hour" value={time} aria-label="食べた時刻" onChange={(e) => setTime(e.target.value)}>
            <option value="">時刻なし</option>
            {hours.map((h) => (
              <option key={h} value={h}>
                {timeLabel(h)}
              </option>
            ))}
          </select>
        </div>
        {editWhen && (
          <div className="meal-field-row">
            <label className="meal-field">
              <span>日付</span>
              <input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
            </label>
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
          </div>
        )}
        {!time && (
          <button type="button" className="meal-link-button" onClick={() => setTime(`${nowTime().slice(0, 2)}:00`)}>
            今の時刻にする
          </button>
        )}
      </section>

      {detail.people.length > 1 && (
        <section className="panel">
          <h3 className="meal-label">食べた人を変更</h3>
          <div className="meal-who__chips" role="radiogroup" aria-label="食べた人">
            {detail.people.map((p) => (
              <button
                key={p.id}
                type="button"
                role="radio"
                aria-checked={p.id === personId}
                className={p.id === personId ? "meal-who__chip meal-who__chip--on" : "meal-who__chip"}
                onClick={() => setPersonId(p.id)}
              >
                {p.name}
              </button>
            ))}
          </div>
          {personId !== detail.personId && (
            <p className="note">更新すると、{detail.people.find((p) => p.id === personId)?.name ?? ""}の記録に移ります。</p>
          )}
        </section>
      )}

      {detail.people.length > 1 && (
        <section className="panel">
          <h3 className="meal-label">ほかの人にコピー</h3>
          <div className="meal-who__chips" role="group" aria-label="コピー先の人">
            {detail.people
              .filter((p) => p.id !== detail.personId)
              .map((p) => (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={copyTo.has(p.id)}
                  className={copyTo.has(p.id) ? "meal-who__chip meal-who__chip--on" : "meal-who__chip"}
                  onClick={() => {
                    const next = new Set(copyTo);
                    if (next.has(p.id)) next.delete(p.id);
                    else next.add(p.id);
                    setCopyTo(next);
                    setCopied(null);
                  }}
                >
                  {p.name}
                </button>
              ))}
          </div>
          <p className="note">この画面の量・日付・食事区分・時刻のまま写します(この記録はそのまま残ります)。</p>
          <div className="buttons">
            <button type="button" className="button--secondary" disabled={busy || copyTo.size === 0} onClick={() => void copy()}>
              コピーする
            </button>
          </div>
          {copied && (
            <p className="message" role="status">
              {copied}
            </p>
          )}
        </section>
      )}

      <section className="panel">
        <label className="meal-field">
          <span className="meal-label">備考</span>
          <textarea className="meal-note" value={note} maxLength={200} rows={2} placeholder="メモ(任意)" onChange={(e) => setNote(e.target.value)} />
        </label>
        {food && <SourceNote food={food} />}
      </section>

      {error && <p className="message message--error">{error}</p>}
      <div className="meal-actions meal-actions--sticky">
        <button
          type="button"
          className="button--secondary meal-danger"
          disabled={busy}
          onClick={() => {
            if (window.confirm(`${shortDate(detail.date)}の「${detail.name}」の記録を削除しますか?`)) void send({ method: "DELETE" }, detail.slot);
          }}
        >
          削除する
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void send({ method: "PATCH", body: JSON.stringify({ ratio, date, slot, time: time || null, note, personId }) }, slot)}
        >
          更新する
        </button>
      </div>
    </div>
  );
}
