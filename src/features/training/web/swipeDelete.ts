/**
 * 行を左へ払って消す(PR #97。ユーザー依頼「よくあるスライドして削除ボタンが出る。最後までスライドするとそのまま削除」)。
 * - 左へ払うと、行が指について動き、右に赤い「削除」が出る。少し払って離すと「削除」が出たまま止まり、押すと消す
 * - 行の幅の半分を超えて払って離すと、そのまま消す(超えたところで「削除」が広がって知らせる)
 * - 開いている行は、行のどこかを押すか、ほかの行を払うと閉じる
 * - onRight があれば、反対(右)へも払える。行の幅の半分を超えて払って離すと onRight を呼び、元に戻る
 *   (PR #98。あと何回のボタンを出す。ユーザー依頼)
 * 縦に動かしたときは何もしない(画面のスクロールに任せる。行に touch-action: pan-y)。
 */
import { useEffect, useRef, type RefObject } from "react";

/** 止まったときに見せる「削除」の幅(px) */
export const DELETE_ACTION_PX = 84;
/** 行の幅のこの割合を超えて払ったら、そのまま消す */
const FULL_RATIO = 0.5;
/** 縦か横かを決めるまでの移動(px)。横が縦の 1.5 倍を超えたら横の操作とみなす */
const AXIS_LOCK_PX = 8;
const MOVE_MS = 180;

export interface SwipeDeleteOptions {
  open: boolean;
  onOpen(): void;
  onClose(): void;
  onDelete(): void;
  /** 右へ最後まで払ったとき(無ければ右へは払えない) */
  onRight?: () => void;
}

function moveTo(el: HTMLElement, x: number, animate: boolean): void {
  el.style.transition = animate ? `transform ${MOVE_MS}ms ease-out` : "none";
  el.style.transform = x === 0 ? "" : `translateX(${x}px)`;
}

/**
 * slide は指について動く行の中身。その親(行)に「削除」のボタンを置く。
 * 払っている間、親に data-swipe を付ける(見た目は CSS): "left"・"full"(そのまま消す距離を超えた)・"right"・"right-full"。
 */
export function useSwipeDelete(slide: RefObject<HTMLElement | null>, options: SwipeDeleteOptions): void {
  const opts = useRef(options);
  opts.current = options;

  useEffect(() => {
    const el = slide.current;
    if (el) moveTo(el, options.open ? -DELETE_ACTION_PX : 0, true);
  }, [slide, options.open]);

  useEffect(() => {
    const el = slide.current;
    if (!el) return;
    const row = el.parentElement;
    let start: { x: number; y: number; id: number; base: number } | null = null;
    let axis: "x" | "y" | null = null;
    let dx = 0;
    /** 払ったあとの click(指を離した所のボタンなど)を止める */
    let swallowClick = false;

    const setFull = (full: boolean) => {
      if (row) row.dataset.swipe = full ? "full" : "";
    };
    const mark = (x: number) => {
      if (!row) return;
      const over = Math.abs(x) > el.offsetWidth * FULL_RATIO;
      row.dataset.swipe = x > 0 ? (over ? "right-full" : "right") : x < 0 ? (over ? "full" : "left") : "";
    };
    const finish = () => {
      start = null;
      axis = null;
      setFull(false);
    };
    const down = (e: PointerEvent) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      swallowClick = false;
      start = { x: e.clientX, y: e.clientY, id: e.pointerId, base: opts.current.open ? -DELETE_ACTION_PX : 0 };
      axis = null;
      dx = start.base;
    };
    const move = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.id) return;
      const mx = e.clientX - start.x;
      const my = e.clientY - start.y;
      if (axis === null) {
        if (Math.abs(mx) < AXIS_LOCK_PX && Math.abs(my) < AXIS_LOCK_PX) return;
        if (Math.abs(mx) > Math.abs(my) * 1.5) {
          axis = "x";
          el.setPointerCapture(e.pointerId);
          // 入力中の欄があれば閉じる(保存される)
          if (document.activeElement instanceof HTMLElement && el.contains(document.activeElement)) document.activeElement.blur();
        } else {
          start = null;
          return;
        }
      }
      e.preventDefault();
      dx = opts.current.onRight ? Math.min(el.offsetWidth, start.base + mx) : Math.min(0, start.base + mx);
      moveTo(el, dx, false);
      mark(dx);
    };
    const up = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.id) return;
      const swiped = axis === "x";
      finish();
      if (!swiped) return;
      swallowClick = true;
      const width = el.offsetWidth;
      if (dx > 0) {
        // 右へ払った: 最後まで払ったら onRight。どちらでも元に戻る(戻りきるまで右の色のまま)
        if (row) row.dataset.swipe = "right";
        if (dx > width * FULL_RATIO) opts.current.onRight?.();
        moveTo(el, 0, true);
        if (opts.current.open) opts.current.onClose();
        window.setTimeout(() => setFull(false), MOVE_MS);
        return;
      }
      if (-dx > width * FULL_RATIO) {
        if (row) row.dataset.swipe = "full";
        moveTo(el, -width, true);
        window.setTimeout(() => {
          opts.current.onDelete();
          // 消せなかったとき(通信の失敗など)は戻す
          window.setTimeout(() => {
            if (!el.isConnected) return;
            setFull(false);
            moveTo(el, 0, true);
          }, 1500);
        }, MOVE_MS);
      } else if (-dx > DELETE_ACTION_PX / 2) {
        moveTo(el, -DELETE_ACTION_PX, true);
        opts.current.onOpen();
      } else {
        moveTo(el, 0, true);
        opts.current.onClose();
      }
    };
    const cancel = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.id) return;
      finish();
      moveTo(el, opts.current.open ? -DELETE_ACTION_PX : 0, true);
    };
    const click = (e: MouseEvent) => {
      if (swallowClick) {
        swallowClick = false;
        e.preventDefault();
        e.stopPropagation();
      } else if (opts.current.open) {
        // 開いている行を押したら、閉じるだけ
        e.preventDefault();
        e.stopPropagation();
        opts.current.onClose();
      }
    };
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", cancel);
    el.addEventListener("click", click, true);
    return () => {
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", cancel);
      el.removeEventListener("click", click, true);
    };
  }, [slide]);
}
