/**
 * ホームの下の「その日のトレーニング」(2026-12-16 ユーザー依頼)。
 * - 開いたときは今日。合計(種目・セット・回数・負荷量・時間・メッツ)と、種目ごとのセットと RM を出す。
 * - 左右にスワイプすると、記録のある前(後)の日へめくる。記録の無い日は飛ばす(Claude の判断。1日ずつだと空の日が続くため)。
 *   今日には、記録が無くても戻れる。矢印のボタンでも同じ。
 * - 2026-12-17: ホームの画面のどこから払ってもめくれるようにし、めくる動きを付けた(ユーザー依頼。サカミルと同じ動き)。
 * - 種目を押すと、その日のその種目の画面。「この日を開く」で、その日の画面。
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { Link } from "../../../core/web/feature-api";
import { setOneRm } from "../shared/calc";
import type { Catalog } from "../shared/catalog";
import { partLabel } from "../shared/exercises";
import type { DayState, TrainingSet } from "../shared/types";
import { dateLabel, kg, tons } from "./format";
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

/** めくる距離: 幅のこの割合を超えるか、速く払ったら次の日へ。足りなければ戻る(サカミルの日をめくる動きと同じ値) */
const FLIP_RATIO = 0.3;
const FLIP_MIN_PX = 40;
const FLIP_VELOCITY = 0.4;
/** 縦か横かを決めるまでの移動(px)。横が縦の 1.5 倍を超えたら横の操作とみなす */
const AXIS_LOCK_PX = 8;
/** 画面の端から始めたスワイプは、OS の操作(戻るなど)に任せる */
const SWIPE_EDGE_PX = 24;
const OUT_MS = 170;
/** めくった先の日が無いときの、指への追従の弱さ */
const RESIST = 0.25;

function reducedMotion(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** めくっている途中の見た目(横に動かし、少し奥に傾ける。サカミルと同じ) */
function pageTransform(dx: number, width: number): string {
  const turn = Math.max(-1, Math.min(1, dx / width));
  return `perspective(1200px) translateX(${dx}px) rotateY(${(turn * 14).toFixed(2)}deg)`;
}

/**
 * swipeRoot(ホームの画面全体)のどこから払っても、めくれる(2026-12-17 ユーザー依頼)。
 * 動き方はサカミルの日をめくる動き(meal/web/DayView.tsx の usePageFlip)に合わせた:
 * 指について横に動いて少し傾き、離すと払った向きへ抜けて、次の日が反対側から入ってくる。
 * 左へ払うと新しい日、右へ払うと前の日。入力欄や data-noswipe の上から始めたときは動かない。
 */
export function DayPager({
  apiFetch,
  featureId,
  today,
  catalog,
  swipeRoot,
}: {
  apiFetch: ApiFetch;
  featureId: string;
  today: string;
  catalog: Catalog;
  swipeRoot: RefObject<HTMLElement | null>;
}) {
  const [date, setDate] = useState(today);
  const [days, setDays] = useState<Map<string, DayState>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const page = useRef<HTMLElement>(null);
  /** めくった向き(1: 新しい日へ、-1: 前の日へ)。次の日が出たら、反対側から入れる */
  const enter = useRef<1 | -1 | 0>(0);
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

  const snapBack = (el: HTMLElement) => {
    el.style.transition = "transform 200ms ease-out, opacity 200ms ease-out";
    el.style.transform = "";
    el.style.opacity = "";
  };

  const go = useCallback((dir: 1 | -1) => {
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
    el.style.transition = `transform ${OUT_MS}ms ease-in, opacity ${OUT_MS}ms ease-in`;
    el.style.transform = pageTransform(-dir * el.offsetWidth * 0.6, el.offsetWidth);
    el.style.opacity = "0";
    window.setTimeout(() => {
      setDate(to);
      // 読み込みに時間がかかるときは、薄くして戻して待つ(届いたら入ってくる)
      window.setTimeout(() => {
        if (!busy.current || !el.isConnected) return;
        el.style.transition = "opacity 150ms";
        el.style.transform = "";
        el.style.opacity = "0.35";
      }, 400);
    }, OUT_MS);
  }, []);

  // 次の日が出たら、めくった向きの反対側から入れる(CSS の @keyframes は機能の外にも効く名前になるので、JS で動かす)
  const shown = day?.date ?? null;
  useEffect(() => {
    const el = page.current;
    const dir = enter.current;
    if (!shown || !el || dir === 0) return;
    enter.current = 0;
    busy.current = false;
    el.style.transition = "none";
    el.style.transform = "";
    el.style.opacity = "";
    if (reducedMotion() || typeof el.animate !== "function") return;
    el.animate(
      [
        { transform: pageTransform(dir * el.offsetWidth * 0.45, el.offsetWidth), opacity: 0 },
        { transform: "none", opacity: 1 },
      ],
      { duration: 260, easing: "cubic-bezier(0.2, 0.7, 0.2, 1)" },
    );
  }, [shown]);

  // 画面全体のスワイプ
  useEffect(() => {
    const root = swipeRoot.current;
    if (!root) return;
    let drag: { x: number; y: number; at: number; axis: "x" | "y" | null } | null = null;
    const onStart = (e: globalThis.TouchEvent) => {
      const t = e.touches[0];
      const target = e.target as HTMLElement | null;
      if (
        busy.current ||
        !t ||
        e.touches.length > 1 ||
        t.clientX < SWIPE_EDGE_PX ||
        t.clientX > window.innerWidth - SWIPE_EDGE_PX ||
        target?.closest("input, select, textarea, [data-noswipe], .training-share")
      ) {
        drag = null;
        return;
      }
      drag = { x: t.clientX, y: t.clientY, at: Date.now(), axis: null };
    };
    const onMove = (e: globalThis.TouchEvent) => {
      const t = e.touches[0];
      const el = page.current;
      if (!drag || !t || !el) return;
      const dx = t.clientX - drag.x;
      const dy = t.clientY - drag.y;
      if (drag.axis === null) {
        if (Math.abs(dx) < AXIS_LOCK_PX && Math.abs(dy) < AXIS_LOCK_PX) return;
        drag.axis = Math.abs(dx) > Math.abs(dy) * 1.5 ? "x" : "y";
      }
      if (drag.axis !== "x" || reducedMotion()) return;
      // めくった先が無い向きは、少しだけ動かす
      const target = dx < 0 ? nav.current.next : nav.current.prev;
      const shift = target ? dx : dx * RESIST;
      el.style.transition = "none";
      el.style.transform = pageTransform(shift, el.offsetWidth);
      el.style.opacity = String(1 - Math.min(0.5, Math.abs(shift) / el.offsetWidth));
    };
    const onEnd = (e: globalThis.TouchEvent) => {
      const d = drag;
      drag = null;
      const t = e.changedTouches[0];
      const el = page.current;
      if (!d || !t || !el) return;
      // touchmove が来ない環境でも動くように、離した位置から測り直す
      const dx = t.clientX - d.x;
      const dy = t.clientY - d.y;
      const axis = d.axis ?? (Math.abs(dx) > Math.abs(dy) * 1.5 ? "x" : "y");
      if (axis !== "x") return;
      const speed = Math.abs(dx) / Math.max(1, Date.now() - d.at);
      const width = el.offsetWidth || window.innerWidth;
      if (Math.abs(dx) >= width * FLIP_RATIO || (Math.abs(dx) >= FLIP_MIN_PX && speed >= FLIP_VELOCITY)) go(dx < 0 ? 1 : -1);
      else snapBack(el);
    };
    const onCancel = () => {
      drag = null;
      if (page.current) snapBack(page.current);
    };
    root.addEventListener("touchstart", onStart, { passive: true });
    root.addEventListener("touchmove", onMove, { passive: true });
    root.addEventListener("touchend", onEnd);
    root.addEventListener("touchcancel", onCancel);
    return () => {
      root.removeEventListener("touchstart", onStart);
      root.removeEventListener("touchmove", onMove);
      root.removeEventListener("touchend", onEnd);
      root.removeEventListener("touchcancel", onCancel);
    };
  }, [swipeRoot, go]);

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
