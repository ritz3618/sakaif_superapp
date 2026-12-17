/**
 * 払ってめくる動き(ホームのその日と、カレンダーの月で使う)。
 * 動き方はサカミルの日をめくる動き(meal/web/DayView.tsx の usePageFlip)に合わせた:
 * 指について横に動いて少し傾き、離すと払った向きへ抜けて、次のページが反対側から入ってくる。
 * 左へ払うと新しい方(dir = 1)、右へ払うと古い方(dir = -1)。
 * CSS の @keyframes は機能の外にも効く名前になるので、JS(style と el.animate)で動かす。
 */
import { useEffect, useRef, type RefObject } from "react";

export type FlipDir = 1 | -1;

/** めくる距離: 幅のこの割合を超えるか、速く払ったらめくる。足りなければ戻る(サカミルと同じ値) */
const FLIP_RATIO = 0.3;
const FLIP_MIN_PX = 40;
const FLIP_VELOCITY = 0.4;
/** 縦か横かを決めるまでの移動(px)。横が縦の 1.5 倍を超えたら横の操作とみなす */
const AXIS_LOCK_PX = 8;
/** 画面の端から始めたスワイプは、OS の操作(戻るなど)に任せる */
const SWIPE_EDGE_PX = 24;
const OUT_MS = 170;
/** めくった先が無いときの、指への追従の弱さ */
const RESIST = 0.25;

export function reducedMotion(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** めくっている途中の見た目(横に動かし、少し奥に傾ける。サカミルと同じ) */
export function pageTransform(dx: number, width: number): string {
  const turn = Math.max(-1, Math.min(1, dx / width));
  return `perspective(1200px) translateX(${dx}px) rotateY(${(turn * 14).toFixed(2)}deg)`;
}

export function snapBack(el: HTMLElement): void {
  el.style.transition = "transform 200ms ease-out, opacity 200ms ease-out";
  el.style.transform = "";
  el.style.opacity = "";
}

/**
 * 払った向きへ抜ける。抜けきったら done を呼ぶ(そこで次のページに切り替える)。
 * 次のページの読み込みに時間がかかるときは、薄くして戻して待つ(届いたら flipIn で入ってくる)。
 */
export function flipOut(el: HTMLElement, dir: FlipDir, done: () => void, stillWaiting: () => boolean): void {
  el.style.transition = `transform ${OUT_MS}ms ease-in, opacity ${OUT_MS}ms ease-in`;
  el.style.transform = pageTransform(-dir * el.offsetWidth * 0.6, el.offsetWidth);
  el.style.opacity = "0";
  window.setTimeout(() => {
    done();
    window.setTimeout(() => {
      if (!stillWaiting() || !el.isConnected) return;
      el.style.transition = "opacity 150ms";
      el.style.transform = "";
      el.style.opacity = "0.35";
    }, 400);
  }, OUT_MS);
}

/** 次のページを、めくった向きの反対側から入れる */
export function flipIn(el: HTMLElement, dir: FlipDir): void {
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
}

export interface PageSwipe {
  /** タッチを受ける範囲 */
  root: RefObject<HTMLElement | null>;
  /** 指について動くページ */
  page: RefObject<HTMLElement | null>;
  /** その向きにめくれる先があるか */
  can(dir: FlipDir): boolean;
  /** めくる(抜ける動きも含めて、呼んだ側で行う) */
  go(dir: FlipDir): void;
  /** めくっている途中か(途中は新しいスワイプを受けない) */
  busy(): boolean;
  /** ここから始めたタッチでは動かない(CSS セレクター) */
  ignore: string;
  /** root が画面に出ているか(出てから聞き始める) */
  ready: boolean;
}

/** root のどこから払っても page がめくれるようにする */
export function usePageSwipe(options: PageSwipe): void {
  // タッチの処理から、いまの値を読む
  const opts = useRef(options);
  opts.current = options;
  const { root, ready } = options;

  useEffect(() => {
    const el0 = root.current;
    if (!el0) return;
    let drag: { x: number; y: number; at: number; axis: "x" | "y" | null } | null = null;
    const onStart = (e: TouchEvent) => {
      const o = opts.current;
      const t = e.touches[0];
      const target = e.target as HTMLElement | null;
      if (
        o.busy() ||
        !t ||
        e.touches.length > 1 ||
        t.clientX < SWIPE_EDGE_PX ||
        t.clientX > window.innerWidth - SWIPE_EDGE_PX ||
        target?.closest(`input, select, textarea, [data-noswipe], ${o.ignore}`)
      ) {
        drag = null;
        return;
      }
      drag = { x: t.clientX, y: t.clientY, at: Date.now(), axis: null };
    };
    const onMove = (e: TouchEvent) => {
      const o = opts.current;
      const t = e.touches[0];
      const el = o.page.current;
      if (!drag || !t || !el) return;
      const dx = t.clientX - drag.x;
      const dy = t.clientY - drag.y;
      if (drag.axis === null) {
        if (Math.abs(dx) < AXIS_LOCK_PX && Math.abs(dy) < AXIS_LOCK_PX) return;
        drag.axis = Math.abs(dx) > Math.abs(dy) * 1.5 ? "x" : "y";
      }
      if (drag.axis !== "x" || reducedMotion()) return;
      // めくった先が無い向きは、少しだけ動かす
      const shift = o.can(dx < 0 ? 1 : -1) ? dx : dx * RESIST;
      el.style.transition = "none";
      el.style.transform = pageTransform(shift, el.offsetWidth);
      el.style.opacity = String(1 - Math.min(0.5, Math.abs(shift) / el.offsetWidth));
    };
    const onEnd = (e: TouchEvent) => {
      const o = opts.current;
      const d = drag;
      drag = null;
      const t = e.changedTouches[0];
      const el = o.page.current;
      if (!d || !t || !el) return;
      // touchmove が来ない環境でも動くように、離した位置から測り直す
      const dx = t.clientX - d.x;
      const dy = t.clientY - d.y;
      const axis = d.axis ?? (Math.abs(dx) > Math.abs(dy) * 1.5 ? "x" : "y");
      if (axis !== "x") return;
      const speed = Math.abs(dx) / Math.max(1, Date.now() - d.at);
      const width = el.offsetWidth || window.innerWidth;
      const dir: FlipDir = dx < 0 ? 1 : -1;
      if (o.can(dir) && (Math.abs(dx) >= width * FLIP_RATIO || (Math.abs(dx) >= FLIP_MIN_PX && speed >= FLIP_VELOCITY))) o.go(dir);
      else snapBack(el);
    };
    const onCancel = () => {
      drag = null;
      const el = opts.current.page.current;
      if (el) snapBack(el);
    };
    el0.addEventListener("touchstart", onStart, { passive: true });
    el0.addEventListener("touchmove", onMove, { passive: true });
    el0.addEventListener("touchend", onEnd);
    el0.addEventListener("touchcancel", onCancel);
    return () => {
      el0.removeEventListener("touchstart", onStart);
      el0.removeEventListener("touchmove", onMove);
      el0.removeEventListener("touchend", onEnd);
      el0.removeEventListener("touchcancel", onCancel);
    };
  }, [root, ready]);
}
