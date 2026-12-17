/**
 * 部位ごとのカレンダー(2026-12-16 ユーザー依頼。今のアプリの「履歴」のカレンダーを参考にした)。
 * - 上に「すべて・胸・背中・脚・肩・腕・腹筋」のタブ。選んだ部位をやった日に印を付ける。
 * - 月は矢印か、左右のスワイプで変える。日を押すと、その日の画面。
 * - 下に、その月にその部位をやった日と種目の一覧。
 * 種目の部位は、本人の種目の一覧(部位の変更を入れたもの)から出す。
 * 2026-12-17(段階4): カレンダーの下に、選んだ部位の週のセット数のグラフ(WeeklySets.tsx)。
 */
import { useEffect, useRef, useState, type TouchEvent } from "react";
import { Link } from "../../../core/web/feature-api";
import { ALL_MAJORS, DEFAULT_CATALOG } from "../shared/catalog";
import { majorLabel, parsePartKey, type MajorPartId } from "../shared/exercises";
import type { HistoryState } from "../shared/types";
import { useCatalog } from "./catalog";
import { calendarCells, dateLabel } from "./format";
import { WeeklySets } from "./WeeklySets";

type ApiFetch = (path: string, init?: RequestInit) => Promise<Response>;

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];
const SWIPE_MIN = 48;

function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function HistoryView({ apiFetch, featureId, initialMonth }: { apiFetch: ApiFetch; featureId: string; initialMonth: string | null }) {
  const catalog = useCatalog(apiFetch).catalog ?? DEFAULT_CATALOG;
  const [month, setMonth] = useState<string | null>(initialMonth);
  const [tab, setTab] = useState<MajorPartId | "all">("all");
  const [state, setState] = useState<HistoryState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    let alive = true;
    setError(null);
    apiFetch(month ? `/history?month=${month}` : "/history")
      .then((r) => r.json() as Promise<HistoryState>)
      .then((s) => alive && setState(s))
      .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [apiFetch, month]);

  if (!state) return error ? <p className="message message--error">{error}</p> : <p className="message">読み込み中…</p>;

  const majorOf = (id: string) => {
    const e = catalog.find(id);
    return e ? (parsePartKey(e.part)?.major ?? null) : null;
  };
  const days = state.days
    .map((d) => ({ date: d.date, exerciseIds: tab === "all" ? d.exerciseIds : d.exerciseIds.filter((id) => majorOf(id) === tab) }))
    .filter((d) => d.exerciseIds.length > 0);
  const marked = new Set(days.map((d) => d.date));
  const [y, m] = state.month.split("-").map(Number) as [number, number];
  const canNext = state.month < state.today.slice(0, 7);
  const go = (delta: number) => {
    if (delta > 0 && !canNext) return;
    setMonth(shiftMonth(state.month, delta));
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
    if (Math.abs(dx) < SWIPE_MIN || Math.abs(dx) < Math.abs(t.clientY - start.y) * 1.5) return;
    go(dx > 0 ? -1 : 1);
  };
  const tabLabel = tab === "all" ? "すべての部位" : majorLabel(tab);

  return (
    <div className="training-screen">
      <div className="training-tabs" role="tablist" aria-label="部位">
        {(["all", ...ALL_MAJORS] as const).map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>
            {t === "all" ? "すべて" : majorLabel(t)}
          </button>
        ))}
      </div>
      <section className="training-history" aria-label="カレンダー" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        <div className="training-pager__head">
          <button type="button" className="training-pager__arrow" onClick={() => go(-1)} aria-label="前の月">
            ‹
          </button>
          <h2>
            {y}年{m}月
          </h2>
          <button type="button" className="training-pager__arrow" onClick={() => go(1)} disabled={!canNext} aria-label="次の月">
            ›
          </button>
        </div>
        <div className="training-history__grid">
          {WEEKDAYS.map((w) => (
            <span key={w} className="training-history__weekday">
              {w}
            </span>
          ))}
          {calendarCells(state.month).map((date) => {
            const inMonth = date.startsWith(state.month);
            const day = Number(date.slice(8));
            const cls = [
              "training-history__day",
              !inMonth && "training-history__day--off",
              inMonth && date > state.today && "training-history__day--future",
              inMonth && marked.has(date) && "training-history__day--done",
              date === state.today && "training-history__day--today",
            ]
              .filter(Boolean)
              .join(" ");
            if (!inMonth || date > state.today)
              return (
                <span key={date} className={cls}>
                  {day}
                </span>
              );
            return (
              <Link key={date} href={`/${featureId}/day/${date}/`} className={cls} aria-label={`${m}月${day}日${marked.has(date) ? "(記録あり)" : ""}`}>
                {day}
              </Link>
            );
          })}
        </div>
      </section>
      <WeeklySets state={state} catalog={catalog} tab={tab} />
      <section className="training-history__list" aria-label="記録のある日">
        <h3>
          {m}月の{tabLabel}: <strong>{days.length}</strong>日
        </h3>
        {days.length === 0 ? (
          <p className="note">この月の記録はありません。</p>
        ) : (
          <ul className="training-daylist">
            {[...days].reverse().map((d) => (
              <li key={d.date}>
                <Link href={`/${featureId}/day/${d.date}/`} className="training-daylist__item">
                  <span className="training-daylist__name">{dateLabel(d.date)}</span>
                  <span className="training-daylist__sets">{d.exerciseIds.map((id) => catalog.find(id)?.name ?? id).join("、")}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
