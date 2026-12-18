/**
 * ホームの下の「その日のトレーニング」(2026-12-16 ユーザー依頼)。
 * - 開いたときは今日。合計(種目・セット・回数・負荷量・時間・メッツ)と、種目ごとのセットと RM を出す。
 * - 左右にスワイプすると、記録のある前(後)の日へめくる。記録の無い日は飛ばす(Claude の判断。1日ずつだと空の日が続くため)。
 *   今日には、記録が無くても戻れる。矢印のボタンでも同じ。
 * - 2026-12-17: ホームの画面のどこから払ってもめくれるようにし、めくる動きを付けた(ユーザー依頼。サカミルと同じ動き)。
 *   同じ日のうちに、上の色の帯(カレンダーと負荷量)を払ったときは月をめくるように変えた(ユーザー依頼)。
 * - 種目を押すと、その日のその種目の画面。「この日を開く」で、その日の画面。
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { Link } from "../../../core/web/feature-api";
import { setOneRm } from "../shared/calc";
import type { Catalog } from "../shared/catalog";
import { partLabel } from "../shared/exercises";
import { setLabels, type DayState, type TrainingSet } from "../shared/types";
import { dateLabel, kg, tons } from "./format";
import { flipIn, flipOut, reducedMotion, snapBack, usePageSwipe, type FlipDir } from "./pageSwipe";
import { ShareButton } from "./ShareButton";

type ApiFetch = (path: string, init?: RequestInit) => Promise<Response>;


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
  // 番号: ふつうのセットは 1, 2, …、アップは UP、ドロップは ↳(PR #96)
  const labels = new Map(day.exercises.map((ex) => [ex.exerciseId, setLabels(ex.sets)]));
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
                <li
                  key={s.id}
                  className={[s.reps === null && "training-today__undone", s.kind && `training-today__set--${s.kind}`].filter(Boolean).join(" ") || undefined}
                >
                  <span className="training-today__no">{labels.get(ex.exerciseId)![i]}</span>
                  {time ? (
                    <span className="training-today__reps">{s.reps === null ? "−" : `${s.reps} 秒`}</span>
                  ) : (
                    <>
                      <span className="training-today__weight">{weightText(s, e?.method)}</span>
                      <span className="training-today__x">×</span>
                      <span className="training-today__reps">{s.reps === null ? "−" : `${s.reps} 回`}</span>
                    </>
                  )}
                  {s.memo && <span className="training-today__memo">{s.memo}</span>}
                </li>
              ))}
            </ol>
          </Link>
        );
      })}
    </div>
  );
}

/**
 * swipeRoot(ホームの画面全体)のどこから払っても、めくれる(2026-12-17 ユーザー依頼)。動きは pageSwipe.ts。
 * 左へ払うと新しい日、右へ払うと前の日。入力欄や data-noswipe・上の色の帯の上から始めたときは動かない。
 */
export function DayPager({
  apiFetch,
  featureId,
  today,
  catalog,
  swipeRoot,
  onDate,
}: {
  apiFetch: ApiFetch;
  featureId: string;
  today: string;
  catalog: Catalog;
  swipeRoot: RefObject<HTMLElement | null>;
  /** 出している日が変わったとき(ホームの「トレーニング追加」をその日にする) */
  onDate?(date: string): void;
}) {
  const [date, setDate] = useState(today);
  useEffect(() => onDate?.(date), [date, onDate]);
  const [days, setDays] = useState<Map<string, DayState>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const page = useRef<HTMLElement>(null);
  /** めくった向き(1: 新しい日へ、-1: 前の日へ)。次の日が出たら、反対側から入れる */
  const enter = useRef<FlipDir | 0>(0);
  const busy = useRef(false);
  const day = days.get(date) ?? null;

  const fetchDay = useCallback(
    (d: string) =>
      apiFetch(`/day/${d}`)
        .then((r) => r.json() as Promise<DayState>)
        .then((s) => setDays((prev) => (prev.has(s.date) ? prev : new Map(prev).set(s.date, s)))),
    [apiFetch],
  );

  useEffect(() => {
    if (days.has(date)) return;
    let alive = true;
    setError(null);
    fetchDay(date).catch((e: unknown) => {
      if (!alive) return;
      setError(e instanceof Error ? e.message : String(e));
      busy.current = false;
      if (page.current) {
        page.current.style.transform = "";
        page.current.style.opacity = "";
      }
    });
    return () => {
      alive = false;
    };
  }, [date, days, fetchDay]);

  const prev = day?.prevDate ?? null;
  // 今日には、記録が無くても戻れる
  const next = day ? (day.nextDate ?? (date < today ? today : null)) : null;

  // 前の記録の日は先に読んでおく(めくったとき、すぐ出るように)
  useEffect(() => {
    if (prev && !days.has(prev)) fetchDay(prev).catch(() => undefined);
  }, [prev, days, fetchDay]);

  // 画面全体のタッチから使うので、いまの値を ref に置く
  const nav = useRef({ prev, next });
  nav.current = { prev, next };

  const go = useCallback((dir: FlipDir) => {
    const to = dir > 0 ? nav.current.next : nav.current.prev;
    const el = page.current;
    if (busy.current) return;
    if (!to) {
      if (el) snapBack(el);
      return;
    }
    if (!el || reducedMotion()) {
      setDate(to);
      return;
    }
    busy.current = true;
    enter.current = dir;
    flipOut(el, dir, () => setDate(to), () => busy.current);
  }, []);

  // 次の日が出たら、めくった向きの反対側から入れる
  const shown = day?.date ?? null;
  useEffect(() => {
    const el = page.current;
    const dir = enter.current;
    if (!shown || !el || dir === 0) return;
    enter.current = 0;
    busy.current = false;
    flipIn(el, dir);
  }, [shown]);

  // 画面全体のスワイプ。上の色の帯(カレンダーと負荷量)は月をめくるので、そこから始めたときは動かない(2026-12-17 ユーザー依頼)
  usePageSwipe({
    root: swipeRoot,
    page,
    can: (dir) => Boolean(dir > 0 ? nav.current.next : nav.current.prev),
    go,
    busy: () => busy.current,
    ignore: ".training-share, .training-hero",
    // ホームの画面と同時に出るので、出たときには swipeRoot が付いている
    ready: true,
  });

  const hasRecords = day ? day.exercises.length > 0 : false;
  return (
    <section ref={page} className="training-pager" aria-label="その日のトレーニング">
      <div className="training-pager__head">
        <button type="button" className="training-pager__arrow" onClick={() => go(-1)} disabled={!prev} aria-label="前の記録">
          ‹
        </button>
        <h2>
          {dateLabel(date, date.slice(0, 4) !== today.slice(0, 4))}
          {date === today && <span className="training-pager__today">今日</span>}
        </h2>
        <button type="button" className="training-pager__arrow" onClick={() => go(1)} disabled={!next} aria-label="次の記録">
          ›
        </button>
      </div>
      {!day ? (
        error ? <p className="message message--error">{error}</p> : <p className="message">読み込み中…</p>
      ) : (
        <div className="training-pager__body">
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
              {prev && "右へ払うと、前の記録を見られます。"}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
