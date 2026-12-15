/**
 * 筋トレ記録のホーム(今のアプリのホームを引き継ぐ。2026-12-16)。
 * - 月のカレンダー(記録のある日に印。押すとその日)
 * - 負荷量: 7日間・28日間・これまで。今週から5週前までの週ごとの棒
 * - 今月の日数と、これまでの日数
 * 乗り物の換算は、さぶろーの換算に置き換える予定(段階6)なので、まだ出さない。
 */
import { useEffect, useState } from "react";
import { Link } from "../../../core/web/feature-api";
import type { HomeState } from "../shared/types";
import { dateLabel, tons } from "./format";

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];

function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function Calendar({ state, featureId, onMonth }: { state: HomeState; featureId: string; onMonth(month: string): void }) {
  const [y, m] = state.month.split("-").map(Number) as [number, number];
  const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const trained = new Set(state.trainedDates);
  const cells: (string | null)[] = [...Array<null>(first).fill(null)];
  for (let d = 1; d <= days; d++) cells.push(`${state.month}-${String(d).padStart(2, "0")}`);
  return (
    <section className="training-calendar">
      <div className="training-calendar__head">
        <button type="button" className="button--secondary button--small" onClick={() => onMonth(shiftMonth(state.month, -1))} aria-label="前の月">
          ◀
        </button>
        <h2>
          {y}年{m}月
        </h2>
        <button
          type="button"
          className="button--secondary button--small"
          disabled={state.month >= state.today.slice(0, 7)}
          onClick={() => onMonth(shiftMonth(state.month, 1))}
          aria-label="次の月"
        >
          ▶
        </button>
      </div>
      <div className="training-calendar__grid">
        {WEEKDAYS.map((w) => (
          <span key={w} className="training-calendar__weekday">
            {w}
          </span>
        ))}
        {cells.map((date, i) =>
          date ? (
            <Link
              key={date}
              href={`/${featureId}/day/${date}/`}
              className={[
                "training-calendar__day",
                trained.has(date) && "training-calendar__day--done",
                date === state.today && "training-calendar__day--today",
                date > state.today && "training-calendar__day--future",
              ]
                .filter(Boolean)
                .join(" ")}
            >
              {Number(date.slice(8))}
            </Link>
          ) : (
            <span key={`e${i}`} />
          ),
        )}
      </div>
      <p className="training-calendar__count">
        今月 <strong>{state.monthDays}</strong> 日 / これまで <strong>{state.totalDays}</strong> 日
      </p>
    </section>
  );
}

function Loads({ state }: { state: HomeState }) {
  const max = Math.max(1, ...state.weeks.map((w) => w.load));
  return (
    <section className="training-loads">
      <div className="training-loads__tiles">
        <div className="training-loads__tile">
          <span>7日間</span>
          <strong>{tons(state.load7)}</strong>
        </div>
        <div className="training-loads__tile">
          <span>28日間</span>
          <strong>{tons(state.load28)}</strong>
        </div>
        <div className="training-loads__tile">
          <span>これまで</span>
          <strong>{tons(state.loadTotal)}</strong>
        </div>
      </div>
      <ul className="training-weeks" aria-label="週ごとの負荷量">
        {state.weeks.map((w, i) => (
          <li key={w.start}>
            <span className="training-weeks__label">{i === 0 ? "今週" : `${i}週前`}</span>
            <span className="training-weeks__bar">
              <span style={{ width: `${(w.load / max) * 100}%` }} />
            </span>
            <span className="training-weeks__value">{tons(w.load)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function HomeView({ apiFetch, featureId }: { apiFetch(path: string, init?: RequestInit): Promise<Response>; featureId: string }) {
  const [month, setMonth] = useState<string | null>(null);
  const [state, setState] = useState<HomeState | null>(null);
  const [error, setError] = useState<string | null>(null);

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
    <div className="training-screen">
      <Link href={`/${featureId}/day/${state.today}/`} className="training-start">
        ＋ 今日のトレーニング({dateLabel(state.today)})
      </Link>
      <Calendar state={state} featureId={featureId} onMonth={setMonth} />
      <Loads state={state} />
    </div>
  );
}
