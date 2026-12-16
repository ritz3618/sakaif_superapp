/**
 * ホームの下の「その日のトレーニング」(2026-12-16 ユーザー依頼)。
 * - 開いたときは今日。合計(種目・セット・回数・負荷量・時間・メッツ)と、種目ごとのセットと RM を出す。
 * - 左右にスワイプすると、記録のある前(後)の日へめくる。記録の無い日は飛ばす(Claude の判断。1日ずつだと空の日が続くため)。
 *   今日には、記録が無くても戻れる。矢印のボタンでも同じ。
 * - 種目を押すと、その日のその種目の画面。「この日を開く」で、その日の画面。
 */
import { useEffect, useRef, useState, type TouchEvent } from "react";
import { Link } from "../../../core/web/feature-api";
import { setOneRm } from "../shared/calc";
import type { Catalog } from "../shared/catalog";
import { partLabel } from "../shared/exercises";
import type { DayState, TrainingSet } from "../shared/types";
import { dateLabel, kg, tons } from "./format";
import { ShareButton } from "./ShareButton";

type ApiFetch = (path: string, init?: RequestInit) => Promise<Response>;

/** これだけ横に動かしたら、めくる(px) */
const SWIPE_MIN = 48;

function weightText(s: TrainingSet, method: string | undefined): string {
  if (method === "bodyweight" || method === "bodyweight_unilateral") return s.weight ? `自重+${kg(s.weight)} kg` : "自重";
  return s.weight === null ? "−" : `${kg(s.weight)} kg`;
}

function Totals({ day }: { day: DayState }) {
  const t = day.totals;
  const cells: [string, string][] = [
    ["種目", `${t.exercises}`],
    ["セット", `${t.sets}`],
    ["回数", `${t.reps}`],
    ["負荷量", tons(t.load)],
    ["時間", `${Math.round(t.minutes)}分`],
    ["メッツ", t.mets !== null ? t.mets.toFixed(1) : "−"],
  ];
  return (
    <div className="training-totals training-totals--compact">
      {cells.map(([label, value]) => (
        <div key={label}>
          <span>{label}</span>
          <strong>{value}</strong>
        </div>
      ))}
    </div>
  );
}

function Cards({ day, catalog, featureId }: { day: DayState; catalog: Catalog; featureId: string }) {
  return (
    <div className="training-today">
      {day.exercises.map((ex) => {
        const e = catalog.find(ex.exerciseId);
        const rms = ex.sets.map((s) => (e ? setOneRm(e, s) : null));
        const values = rms.filter((v): v is number => v !== null);
        const best = values.length > 0 ? Math.max(...values) : null;
        const prior = day.bests[ex.exerciseId];
        const record = best !== null && prior !== undefined && best > prior + 1e-9;
        const time = e?.method === "time";
        return (
          <Link key={ex.exerciseId} href={`/${featureId}/day/${day.date}/ex/${ex.exerciseId}/`} className="training-today__card">
            <div className="training-today__head">
              <div className="training-today__title">
                <strong>{e?.name ?? ex.exerciseId}</strong>
                {e && <small>{partLabel(e.part)}</small>}
              </div>
              {best !== null && (
                <span>
                  {record && <span title="自己ベスト更新">🏆 </span>}
                  RM {kg(Math.round(best * 10) / 10)} kg
                </span>
              )}
            </div>
            <ol className="training-today__sets">
              {ex.sets.map((s, i) => (
                <li key={s.id} className={s.reps === null ? "training-today__undone" : undefined}>
                  <span className="training-today__no">{i + 1}</span>
                  {time ? (
                    <span className="training-today__reps">{s.reps === null ? "−" : `${s.reps} 秒`}</span>
                  ) : (
                    <>
                      <span className="training-today__weight">{weightText(s, e?.method)}</span>
                      <span className="training-today__x">×</span>
                      <span className="training-today__reps">{s.reps === null ? "−" : `${s.reps} 回`}</span>
                    </>
                  )}
                </li>
              ))}
            </ol>
          </Link>
        );
      })}
    </div>
  );
}

export function DayPager({ apiFetch, featureId, today, catalog }: { apiFetch: ApiFetch; featureId: string; today: string; catalog: Catalog }) {
  const [date, setDate] = useState(today);
  const [direction, setDirection] = useState<"prev" | "next" | null>(null);
  const [days, setDays] = useState<Map<string, DayState>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const day = days.get(date) ?? null;

  useEffect(() => {
    if (days.has(date)) return;
    let alive = true;
    setError(null);
    apiFetch(`/day/${date}`)
      .then((r) => r.json() as Promise<DayState>)
      .then((s) => alive && setDays((prev) => new Map(prev).set(s.date, s)))
      .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [apiFetch, date, days]);

  const prev = day?.prevDate ?? null;
  // 今日には、記録が無くても戻れる
  const next = day ? (day.nextDate ?? (date < today ? today : null)) : null;
  const go = (to: string | null, dir: "prev" | "next") => {
    if (!to) return;
    setDirection(dir);
    setDate(to);
  };
  const onTouchStart = (e: TouchEvent) => {
    const t = e.touches[0];
    touch.current = t ? { x: t.clientX, y: t.clientY } : null;
  };
  const onTouchEnd = (e: TouchEvent) => {
    const start = touch.current;
    const t = e.changedTouches[0];
    touch.current = null;
    if (!start || !t) return;
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) < SWIPE_MIN || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    // 右へ動かすと前の日(ページを戻す向き)
    if (dx > 0) go(prev, "prev");
    else go(next, "next");
  };

  const hasRecords = day ? day.exercises.length > 0 : false;
  return (
    <section className="training-pager" aria-label="その日のトレーニング" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
      <div className="training-pager__head">
        <button type="button" className="training-pager__arrow" onClick={() => go(prev, "prev")} disabled={!prev} aria-label="前の記録">
          ‹
        </button>
        <h2>
          {dateLabel(date, date.slice(0, 4) !== today.slice(0, 4))}
          {date === today && <span className="training-pager__today">今日</span>}
        </h2>
        <button type="button" className="training-pager__arrow" onClick={() => go(next, "next")} disabled={!next} aria-label="次の記録">
          ›
        </button>
      </div>
      {!day ? (
        error ? <p className="message message--error">{error}</p> : <p className="message">読み込み中…</p>
      ) : (
        <div key={date} className={`training-pager__body${direction ? ` training-pager__body--${direction}` : ""}`}>
          {hasRecords ? (
            <>
              <Totals day={day} />
              <Cards day={day} catalog={catalog} featureId={featureId} />
              <div className="training-pager__foot">
                <ShareButton day={day} catalog={catalog} />
                <Link href={`/${featureId}/day/${date}/`} className="training-pager__open">
                  この日を開く ›
                </Link>
              </div>
            </>
          ) : (
            <p className="note training-pager__empty">
              {date === today ? "今日はまだ記録がありません。" : "この日の記録はありません。"}
              {prev && "右へスワイプすると、前の記録を見られます。"}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
