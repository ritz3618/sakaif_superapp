/**
 * 筋トレ記録のホーム。
 * 並びは今のアプリ(筋トレMEMO)のホームと同じにする(ユーザー指定 2026-12-16。色は真似なくてよい)。
 * - 上の帯: 左に月のカレンダー(前後の月の日も薄く出す)と、今月とこれまでの日数。右に負荷量の3枚(7日間と週ごとの棒・28日間・これまで)
 * - 「今日のトレーニング追加」のボタン
 * - その下に、その日のトレーニング(合計と種目ごとのセット・RM)。左右のスワイプで前の記録へめくる(DayPager。2026-12-16 ユーザー依頼)
 * - 月の見出しを押すと、部位ごとのカレンダー(HistoryView)
 * 乗り物の換算は、さぶろーの換算に置き換える予定(段階6)なので、まだ出さない。
 */
import { useEffect, useRef, useState } from "react";
import { Link } from "../../../core/web/feature-api";
import { DEFAULT_CATALOG } from "../shared/catalog";
import type { HomeState } from "../shared/types";
import { useCatalog } from "./catalog";
import { DayPager } from "./DayPager";
import { calendarCells, tons } from "./format";

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];

function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function Calendar({ state, featureId, onMonth }: { state: HomeState; featureId: string; onMonth(month: string): void }) {
  const [y, m] = state.month.split("-").map(Number) as [number, number];
  const trained = new Set(state.trainedDates);
  return (
    <section className="training-cal" aria-label="カレンダー">
      <div className="training-cal__head">
        <button type="button" className="training-cal__nav" onClick={() => onMonth(shiftMonth(state.month, -1))} aria-label="前の月">
          ‹
        </button>
        <Link href={`/${featureId}/history/?month=${state.month}`} className="training-cal__title" aria-label="部位ごとのカレンダーを開く">
          <small>{y}年</small>
          {m}月
        </Link>
        <button
          type="button"
          className="training-cal__nav"
          disabled={state.month >= state.today.slice(0, 7)}
          onClick={() => onMonth(shiftMonth(state.month, 1))}
          aria-label="次の月"
        >
          ›
        </button>
      </div>
      <div className="training-cal__grid">
        {WEEKDAYS.map((w) => (
          <span key={w} className="training-cal__weekday">
            {w}
          </span>
        ))}
        {calendarCells(state.month).map((date) => {
          const inMonth = date.startsWith(state.month);
          const day = Number(date.slice(8));
          if (!inMonth || date > state.today)
            return (
              <span key={date} className={`training-cal__day ${inMonth ? "training-cal__day--future" : "training-cal__day--off"}`}>
                {day}
              </span>
            );
          return (
            <Link
              key={date}
              href={`/${featureId}/day/${date}/`}
              className={[
                "training-cal__day",
                trained.has(date) && "training-cal__day--done",
                date === state.today && "training-cal__day--today",
              ]
                .filter(Boolean)
                .join(" ")}
              aria-label={`${m}月${day}日${trained.has(date) ? "(記録あり)" : ""}`}
            >
              {day}
            </Link>
          );
        })}
      </div>
      <div className="training-cal__days">
        <div>
          <span>今月</span>
          <strong>{state.monthDays}</strong>
          <span>日</span>
        </div>
        <div className="training-cal__total">
          <span>これまで</span>
          <strong>{state.totalDays}</strong>
          <span>日</span>
        </div>
      </div>
    </section>
  );
}

function Loads({ state }: { state: HomeState }) {
  const max = Math.max(1, ...state.weeks.map((w) => w.load));
  return (
    <div className="training-loadcards">
      <section className="training-loadcard">
        <h3>負荷量 / 7日間</h3>
        <strong>{tons(state.load7)}</strong>
        <ul className="training-weeks" aria-label="週ごとの負荷量">
          {state.weeks.map((w, i) => (
            <li key={w.start}>
              <span className="training-weeks__label">{i === 0 ? "今週" : `${i}週前`}</span>
              <span className="training-weeks__bar">
                <span style={{ width: `${(w.load / max) * 100}%` }} />
              </span>
            </li>
          ))}
        </ul>
      </section>
      <section className="training-loadcard">
        <h3>負荷量 / 28日間</h3>
        <strong>{tons(state.load28)}</strong>
      </section>
      <section className="training-loadcard">
        <h3>これまでの負荷量</h3>
        <strong>{tons(state.loadTotal)}</strong>
      </section>
    </div>
  );
}

export function HomeView({ apiFetch, featureId }: { apiFetch(path: string, init?: RequestInit): Promise<Response>; featureId: string }) {
  const [month, setMonth] = useState<string | null>(null);
  const [state, setState] = useState<HomeState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const catalog = useCatalog(apiFetch).catalog ?? DEFAULT_CATALOG;
  // ホームの画面のどこから払っても、下のその日のトレーニングがめくれる(2026-12-17 ユーザー依頼)
  const screen = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    apiFetch(month ? `/home?month=${month}` : "/home")
      .then((r) => r.json() as Promise<HomeState>)
      .then((s) => alive && setState(s))
      .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [apiFetch, month]);

  if (!state) return error ? <p className="message message--error">{error}</p> : <p className="message">読み込み中…</p>;
  return (
    <div ref={screen} className="training-screen training-screen--home">
      <div className="training-hero">
        <Calendar state={state} featureId={featureId} onMonth={setMonth} />
        <Loads state={state} />
      </div>
      <Link href={`/${featureId}/history/?month=${state.month}`} className="training-home__history">
        部位ごとのカレンダー ›
      </Link>
      <Link href={`/${featureId}/day/${state.today}/select/`} className="training-start">
        ＋ 今日のトレーニング追加
      </Link>
      <DayPager apiFetch={apiFetch} featureId={featureId} today={state.today} catalog={catalog} swipeRoot={screen} />
    </div>
  );
}
