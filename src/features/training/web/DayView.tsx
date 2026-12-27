/**
 * その日の画面(今のアプリの「その日」を引き継ぐ。2026-12-16)。
 * 合計(種目数・セット数・回数・負荷量・トレーニング時間)と、種目ごとのセット。押すと種目の画面。
 * 下の「共有」で、その日のトレーニングを画像にして共有する(2026-12-16)。
 * 2026-12-17(PR #93。ユーザー依頼): 画面のどこから払っても、前後の日へめくれる(◀ ▶ と同じく1日ずつ。今日より先へは行かない)。
 * 動きはホームのその日と同じ(pageSwipe.ts)。
 * 2026-12-27(ユーザー依頼): 種目の画面で勝ち条件を新しく満たして戻ったら、祝福のポップアップ(celebrate.ts)。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { addDays } from "../../../core/shared/time";
import { Link, navigate } from "../../../core/web/feature-api";
import { DEFAULT_CATALOG } from "../shared/catalog";
import { partLabel } from "../shared/exercises";
import type { DayState, TrainingSet } from "../shared/types";
import { useCatalog } from "./catalog";
import { useCelebration } from "./celebrate";
import { CelebrationDialog } from "./CelebrationDialog";
import { dateLabel, kg, tons } from "./format";
import {
  flipIn,
  flipOut,
  reducedMotion,
  usePageSwipe,
  type FlipDir,
} from "./pageSwipe";
import { ShareButton } from "./ShareButton";

/** めくった向き。日付が変わると画面が作り直されるので、次の画面に渡すためにここに置く */
let enterNext: FlipDir | 0 = 0;

/** セットの文字。アップは「UP」、ドロップは「↳」を前に付ける(PR #96) */
function setText(s: TrainingSet, time: boolean): string {
  const mark = s.kind === "up" ? "UP " : s.kind === "drop" ? "↳" : "";
  if (time) return `${mark}${s.reps ?? "−"}秒`;
  const w = s.weight === null ? "自重" : `${kg(s.weight)}kg`;
  return `${mark}${w}×${s.reps ?? "−"}`;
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
  const root = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLDivElement>(null);
  /** めくった向き。次の日が出たら、反対側から入れる */
  const enter = useRef<FlipDir | 0>(enterNext);
  const busy = useRef(false);
  const nav = useRef({ date, today });
  nav.current = { date, today };

  const go = useCallback(
    (dir: FlipDir) => {
      const { date: d, today: t } = nav.current;
      if (busy.current || (dir > 0 && d >= t)) return;
      const to = `/${featureId}/day/${addDays(d, dir)}/`;
      const el = page.current;
      if (!el || reducedMotion()) {
        navigate(to);
        return;
      }
      busy.current = true;
      enter.current = dir;
      flipOut(
        el,
        dir,
        () => navigate(to),
        () => busy.current,
      );
    },
    [featureId],
  );

  usePageSwipe({
    root,
    page,
    can: (dir) => dir < 0 || nav.current.date < nav.current.today,
    go,
    busy: () => busy.current,
    ignore: ".training-share, .training-start",
    ready: true,
  });

  // 次の日が出たら、めくった向きの反対側から入れる
  const shown = state?.date ?? null;
  useEffect(() => {
    const el = page.current;
    const dir = enter.current;
    if (!shown || !el || dir === 0) return;
    enter.current = 0;
    enterNext = 0;
    busy.current = false;
    flipIn(el, dir);
  }, [shown]);

  // 種目の画面で勝ち条件を新しく満たして戻ったら、祝福のポップアップ(2026-12-27)
  const [celebration, closeCelebration] = useCelebration(date);

  useEffect(() => {
    let alive = true;
    setState(null);
    apiFetch(`/day/${date}`)
      .then((r) => r.json() as Promise<DayState>)
      .then((s) => alive && setState(s))
      .catch((e: unknown) => {
        if (!alive) return;
        setError(e instanceof Error ? e.message : String(e));
        busy.current = false;
        enterNext = 0;
        if (page.current) {
          page.current.style.transform = "";
          page.current.style.opacity = "";
        }
      });
    return () => {
      alive = false;
    };
  }, [apiFetch, date]);

  return (
    <div ref={root} className="training-screen">
      <div ref={page} className="training-dayview__page">
        <div className="training-daynav">
          <Link
            href={`/${featureId}/day/${addDays(date, -1)}/`}
            className="training-daynav__arrow"
            aria-label="前の日"
          >
            ◀
          </Link>
          <h2>{dateLabel(date, true)}</h2>
          {date < today ? (
            <Link
              href={`/${featureId}/day/${addDays(date, 1)}/`}
              className="training-daynav__arrow"
              aria-label="次の日"
            >
              ▶
            </Link>
          ) : (
            <span className="training-daynav__arrow" />
          )}
        </div>
        {!state ? (
          error ? (
            <p className="message message--error">{error}</p>
          ) : (
            <p className="message">読み込み中…</p>
          )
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
                <strong>
                  {state.totals.mets !== null
                    ? state.totals.mets.toFixed(1)
                    : "−"}
                </strong>
              </div>
            </div>
            {state.exercises.length === 0 && (
              <p className="note">
                まだ記録がありません。下のボタンから種目を選んでください。
              </p>
            )}
            <ul className="training-daylist">
              {state.exercises.map(({ exerciseId, sets }) => {
                const e = catalog.find(exerciseId);
                return (
                  <li key={exerciseId}>
                    <Link
                      href={`/${featureId}/day/${date}/ex/${exerciseId}/`}
                      className="training-daylist__item"
                    >
                      <span className="training-daylist__name">
                        {e?.name ?? exerciseId}
                        {sets[0]?.tag && (
                          <span className="training-tag training-tag--mini">
                            {sets[0].tag}
                          </span>
                        )}
                        {e && <small>{partLabel(e.part)}</small>}
                      </span>
                      <span className="training-daylist__sets">
                        {sets
                          .map((s) => setText(s, e?.method === "time"))
                          .join("、")}
                      </span>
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
      </div>
      <Link
        href={`/${featureId}/day/${date}/select/`}
        className="training-start"
      >
        ＋ 種目を選ぶ
      </Link>
      {celebration && <CelebrationDialog celebration={celebration} onClose={closeCelebration} />}
    </div>
  );
}
