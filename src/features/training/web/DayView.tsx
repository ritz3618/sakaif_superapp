/**
 * その日の画面(今のアプリの「その日」を引き継ぐ。2026-12-16)。
 * 合計(種目数・セット数・回数・負荷量・トレーニング時間)と、種目ごとのセット。押すと種目の画面。
 * 下の「共有」で、その日のトレーニングを画像にして共有する(2026-12-16)。
 */
import { useEffect, useState } from "react";
import { addDays } from "../../../core/shared/time";
import { Link } from "../../../core/web/feature-api";
import { DEFAULT_CATALOG } from "../shared/catalog";
import { partLabel } from "../shared/exercises";
import type { DayState, TrainingSet } from "../shared/types";
import { useCatalog } from "./catalog";
import { dateLabel, kg, tons } from "./format";
import { ShareButton } from "./ShareButton";

function setText(s: TrainingSet, time: boolean): string {
  if (time) return `${s.reps ?? "−"}秒`;
  const w = s.weight === null ? "自重" : `${kg(s.weight)}kg`;
  return `${w}×${s.reps ?? "−"}`;
}

export function DayView({
  apiFetch,
  featureId,
  date,
  today,
}: {
  apiFetch(path: string, init?: RequestInit): Promise<Response>;
  featureId: string;
  date: string;
  today: string;
}) {
  const [state, setState] = useState<DayState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const catalog = useCatalog(apiFetch).catalog ?? DEFAULT_CATALOG;

  useEffect(() => {
    let alive = true;
    setState(null);
    apiFetch(`/day/${date}`)
      .then((r) => r.json() as Promise<DayState>)
      .then((s) => alive && setState(s))
      .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [apiFetch, date]);

  return (
    <div className="training-screen">
      <div className="training-daynav">
        <Link href={`/${featureId}/day/${addDays(date, -1)}/`} className="training-daynav__arrow" aria-label="前の日">
          ◀
        </Link>
        <h2>{dateLabel(date, true)}</h2>
        {date < today ? (
          <Link href={`/${featureId}/day/${addDays(date, 1)}/`} className="training-daynav__arrow" aria-label="次の日">
            ▶
          </Link>
        ) : (
          <span className="training-daynav__arrow" />
        )}
      </div>
      {!state ? (
        error ? <p className="message message--error">{error}</p> : <p className="message">読み込み中…</p>
      ) : (
        <>
          <div className="training-totals">
            <div>
              <span>種目</span>
              <strong>{state.totals.exercises}</strong>
            </div>
            <div>
              <span>セット</span>
              <strong>{state.totals.sets}</strong>
            </div>
            <div>
              <span>回数</span>
              <strong>{state.totals.reps}</strong>
            </div>
            <div>
              <span>負荷量</span>
              <strong>{tons(state.totals.load)}</strong>
            </div>
            <div>
              <span>時間</span>
              <strong>{Math.round(state.totals.minutes)}分</strong>
            </div>
            <div>
              <span>メッツ</span>
              <strong>{state.totals.mets !== null ? state.totals.mets.toFixed(1) : "−"}</strong>
            </div>
          </div>
          {state.exercises.length === 0 && <p className="note">まだ記録がありません。下のボタンから種目を選んでください。</p>}
          <ul className="training-daylist">
            {state.exercises.map(({ exerciseId, sets }) => {
              const e = catalog.find(exerciseId);
              return (
                <li key={exerciseId}>
                  <Link href={`/${featureId}/day/${date}/ex/${exerciseId}/`} className="training-daylist__item">
                    <span className="training-daylist__name">
                      {e?.name ?? exerciseId}
                      {sets[0]?.tag && <span className="training-tag training-tag--mini">{sets[0].tag}</span>}
                      {e && <small>{partLabel(e.part)}</small>}
                    </span>
                    <span className="training-daylist__sets">{sets.map((s) => setText(s, e?.method === "time")).join("、")}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
          <div className="training-day__share">
            <ShareButton day={state} catalog={catalog} />
          </div>
        </>
      )}
      <Link href={`/${featureId}/day/${date}/select/`} className="training-start">
        ＋ 種目を選ぶ
      </Link>
    </div>
  );
}
