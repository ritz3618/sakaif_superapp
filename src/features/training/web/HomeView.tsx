/**
 * 筋トレ記録のホーム。
 * 並びは今のアプリ(筋トレMEMO)のホームと同じにする(ユーザー指定 2026-12-16。色は真似なくてよい)。
 * - 上の帯: 左に月のカレンダー(前後の月の日も薄く出す)と、今月とこれまでの日数。右に負荷量の3枚(7日間と週ごとの棒・28日間・これまで)
 * - 「今日のトレーニング追加」のボタン
 * - 今日の種目ごとのセットと、その日の推定1RM のいちばん大きい値
 * 乗り物の換算は、さぶろーの換算に置き換える予定(段階6)なので、まだ出さない。
 */
import { useEffect, useState } from "react";
import { Link } from "../../../core/web/feature-api";
import { estimate1RM, liftedWeight } from "../shared/calc";
import { DEFAULT_CATALOG, type Catalog } from "../shared/catalog";
import type { DayExercise, HomeState, TrainingSet } from "../shared/types";
import { useCatalog } from "./catalog";
import { calendarCells, kg, tons } from "./format";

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
        <h2>
          <small>{y}年</small>
          {m}月
        </h2>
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

function weightText(s: TrainingSet, method: string | undefined): string {
  if (method === "bodyweight" || method === "bodyweight_unilateral") return s.weight ? `自重+${kg(s.weight)} kg` : "自重";
  return s.weight === null ? "−" : `${kg(s.weight)} kg`;
}

/** その日のセットの推定1RM のいちばん大きい値(今のアプリの「RM」) */
function bestRm(ex: DayExercise, catalog: Catalog): number | null {
  const e = catalog.find(ex.exerciseId);
  if (!e || e.method === "time") return null;
  let best = 0;
  for (const s of ex.sets) {
    if (!s.reps) continue;
    const lifted = liftedWeight({ method: e.method, weight: s.weight, reps: s.reps, bodyKg: s.bodyKg, bodyFactor: e.bodyFactor });
    if (lifted !== null) best = Math.max(best, estimate1RM(lifted, s.reps));
  }
  return best > 0 ? best : null;
}

function TodayList({ state, featureId, catalog }: { state: HomeState; featureId: string; catalog: Catalog }) {
  if (state.todayExercises.length === 0) return null;
  return (
    <section className="training-today" aria-label="今日のトレーニング">
      {state.todayExercises.map((ex) => {
        const e = catalog.find(ex.exerciseId);
        const rm = bestRm(ex, catalog);
        const time = e?.method === "time";
        return (
          <Link key={ex.exerciseId} href={`/${featureId}/day/${state.today}/ex/${ex.exerciseId}/`} className="training-today__card">
            <div className="training-today__head">
              <strong>{e?.name ?? ex.exerciseId}</strong>
              {rm !== null && <span>RM {kg(Math.round(rm * 100) / 100)} kg</span>}
            </div>
            <ol className="training-today__sets">
              {ex.sets.map((s, i) => (
                <li key={s.id}>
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
    </section>
  );
}

export function HomeView({ apiFetch, featureId }: { apiFetch(path: string, init?: RequestInit): Promise<Response>; featureId: string }) {
  const [month, setMonth] = useState<string | null>(null);
  const [state, setState] = useState<HomeState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const catalog = useCatalog(apiFetch).catalog ?? DEFAULT_CATALOG;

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
      <div className="training-hero">
        <Calendar state={state} featureId={featureId} onMonth={setMonth} />
        <Loads state={state} />
      </div>
      <Link href={`/${featureId}/day/${state.today}/select/`} className="training-start">
        ＋ 今日のトレーニング追加
      </Link>
      <TodayList state={state} featureId={featureId} catalog={catalog} />
    </div>
  );
}
