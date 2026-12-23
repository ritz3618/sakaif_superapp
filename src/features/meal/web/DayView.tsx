/**
 * 1日の画面(カロミルのメイン画面の使い勝手に合わせる。13-3)。
 * 上から: 人のタブ → 日付(‹ 今日 12/5(土) ›) → 栄養サマリー(収支・PFC バランスを含む) → 食事区分ごとの帯と記録。
 * 右下に「食事を記録」のボタン(今の時刻に合う食事区分で開く)。各区分の帯の「記録」は、その区分で開く。
 * kalori と食品成分表のデータを含む日は、画面の下に出典を1か所だけ出す(kalori の規約で、記録の一覧は画面に1か所で足りる)。
 * 「まとめて操作」(13-13): 記録を選んで(1品ずつ、または食事区分ごとに全部)、家族にコピー・メニューグループに保存・削除する。
 * 第二段階: 月曜は上に先週のふりかえり、サマリーの下にさぶろーのひとこと。
 * 食事区分の記録の下に「筋トレ」の帯と「維持カロリー」(2026-12-09。2026-12-11 に作り直し、その日の収支は栄養サマリーに移した)、「体重とグラフ」、さらにその下にチートデイ・切れ食いの切り替え(ユーザー指定 2026-12-08)。
 * 左右にスワイプすると、前後の日に移る(左へ払うと次の日、右へ払うと前の日。カロミルと同じ向き。ユーザー指定 2026-12-09)。
 */
import { useEffect, useRef, useState, type ReactNode, type TouchEvent } from "react";
import {
  Link,
  navigate,
  type FeatureScreenProps,
} from "../../../core/web/feature-api";
import { MEXT_SOURCE, KALORI_SOURCE } from "../shared/sources";
import { OffSourceLine } from "./SourceNote";
import { entryNutrients, sumEntries } from "../shared/nutrition";
import { EXPORT_DELAY_DAYS, EXPORT_SHORTCUT_NAME, exportOneProblem, exportShortcutUrl, importedNutrients } from "../shared/health";
import type { DayState, Entry, SlotId } from "../shared/types";
import { BulkBar } from "./BulkBar";
import { addDays, dayTitle, errorText, grams, kcal, slotForNow } from "./format";
import { Summary } from "./Summary";
import { EnergyBalance, EnergyPanel, useEnergy } from "./EnergyPanel";
import { SlotIcon } from "./SlotIcon";
import { useSwipeDelete } from "./swipeDelete";
import { DayModePanel, goalBadge, Saburo, WeeklyReviewPanel } from "./DayPlan";

/** 1日の画面。slot を渡すと、その食事区分のところまで送って開く(記録の詳細・追加の画面から戻るとき。2026-12-13 ユーザー指定) */
export function dayHref(
  featureId: string,
  date: string,
  personId: number,
  slot?: SlotId,
): string {
  return `/${featureId}/?date=${date}&person=${personId}${slot ? `&at=${slot}` : ""}`;
}

/** 1日の画面の、食事区分の欄の id(戻ったときに、そこまで送る) */
export function slotAnchor(slot: string): string {
  return `meal-slot-${slot}`;
}

export function addHref(
  featureId: string,
  personId: number,
  date: string,
  slot: SlotId,
): string {
  return `/${featureId}/add/?person=${personId}&date=${date}&slot=${slot}`;
}

function PersonTabs({
  state,
  onSelect,
}: {
  state: DayState;
  onSelect(id: number): void;
}) {
  if (state.people.length < 2) return null;
  return (
    <nav className="meal-tabs" aria-label="記録する人" data-noswipe>
      {state.people.map((p) => (
        <button
          key={p.id}
          type="button"
          className={
            p.id === state.personId ? "meal-tab meal-tab--on" : "meal-tab"
          }
          aria-current={p.id === state.personId}
          onClick={() => p.id !== state.personId && onSelect(p.id)}
        >
          {p.isSelf ? "自分" : p.name}
        </button>
      ))}
    </nav>
  );
}

/**
 * 日をめくる動き(2026-12-09)。指に合わせて画面が横に動き、離すと次の日の画面がめくれて入ってくる。
 * ‹ › と「今日」のボタンでも同じように動く。動きを減らす設定(prefers-reduced-motion)のときは動かさない。
 * DayView は日が変わると作り直されるので、次の画面がどちらから入るかは、ここ(モジュールの変数)で渡す。
 */
let enterFrom: { date: string; personId: number; dir: 1 | -1 } | null = null;

/** めくる距離: 幅のこの割合を超えるか、速く払ったら次の日へ。足りなければ戻る */
const FLIP_RATIO = 0.3;
const FLIP_MIN_PX = 40;
const FLIP_VELOCITY = 0.4;
/** 縦か横かを決めるまでの移動(px)。横が縦の 1.5 倍を超えたら横の操作とみなす */
const AXIS_LOCK_PX = 8;
/** 画面の端から始めたスワイプは、OS の操作(戻るなど)に任せる */
const SWIPE_EDGE_PX = 24;
const OUT_MS = 170;

function reducedMotion(): boolean {
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/** めくっている途中の見た目(横に動かし、少し奥に傾ける) */
function pageTransform(dx: number, width: number): string {
  const turn = Math.max(-1, Math.min(1, dx / width));
  return `perspective(1200px) translateX(${dx}px) rotateY(${(turn * 14).toFixed(2)}deg)`;
}

/** 左右のスワイプ・‹ › で前後の日に移る。入力欄や、横に動く部品の上から始めたときは動かない */
function usePageFlip(state: DayState, onDate: (date: string) => void) {
  const page = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    x: number;
    y: number;
    at: number;
    axis: "x" | "y" | null;
    dx: number;
  } | null>(null);
  const busy = useRef(false);
  const [enter] = useState<1 | -1 | 0>(() => {
    const e = enterFrom;
    enterFrom = null;
    return e && e.date === state.date && e.personId === state.personId
      ? e.dir
      : 0;
  });

  const go = (next: string) => {
    const el = page.current;
    if (busy.current || next === state.date) return;
    if (!el || reducedMotion()) {
      onDate(next);
      return;
    }
    busy.current = true;
    const dir = next > state.date ? 1 : -1;
    enterFrom = { date: next, personId: state.personId, dir };
    el.style.transition = `transform ${OUT_MS}ms ease-in, opacity ${OUT_MS}ms ease-in`;
    el.style.transform = pageTransform(
      -dir * el.offsetWidth * 0.6,
      el.offsetWidth,
    );
    el.style.opacity = "0";
    window.setTimeout(() => {
      onDate(next);
      // 読み込みに時間がかかるときは、薄くした今の画面を戻して待つ(届いたら、次の日の画面に替わる)
      window.setTimeout(() => {
        if (!el.isConnected) return;
        el.style.transition = "opacity 150ms";
        el.style.transform = "";
        el.style.opacity = "0.35";
      }, 400);
    }, OUT_MS);
  };

  const snapBack = (el: HTMLElement) => {
    el.style.transition = "transform 200ms ease-out, opacity 200ms ease-out";
    el.style.transform = "";
    el.style.opacity = "";
  };

  const handlers = {
    onTouchStart(e: TouchEvent<HTMLElement>) {
      const t = e.touches[0];
      const target = e.target as HTMLElement;
      if (
        busy.current ||
        !t ||
        e.touches.length > 1 ||
        t.clientX < SWIPE_EDGE_PX ||
        t.clientX > window.innerWidth - SWIPE_EDGE_PX ||
        target.closest("input, select, textarea, [data-noswipe]")
      ) {
        drag.current = null;
        return;
      }
      drag.current = {
        x: t.clientX,
        y: t.clientY,
        at: Date.now(),
        axis: null,
        dx: 0,
      };
    },
    onTouchMove(e: TouchEvent<HTMLElement>) {
      const d = drag.current;
      const t = e.touches[0];
      const el = page.current;
      if (!d || !t || !el) return;
      const dx = t.clientX - d.x;
      const dy = t.clientY - d.y;
      if (d.axis === null) {
        if (Math.abs(dx) < AXIS_LOCK_PX && Math.abs(dy) < AXIS_LOCK_PX) return;
        d.axis = Math.abs(dx) > Math.abs(dy) * 1.5 ? "x" : "y";
      }
      if (d.axis !== "x") return;
      d.dx = dx;
      if (reducedMotion()) return;
      el.style.transition = "none";
      el.style.transform = pageTransform(dx, el.offsetWidth);
      el.style.opacity = String(
        1 - Math.min(0.5, Math.abs(dx) / el.offsetWidth),
      );
    },
    onTouchEnd(e: TouchEvent<HTMLElement>) {
      const d = drag.current;
      drag.current = null;
      const el = page.current;
      const t = e.changedTouches[0];
      if (!d || !t || !el) return;
      // touchmove が来ない環境(テストなど)でも動くように、離した位置から測り直す
      const dx = t.clientX - d.x;
      const dy = t.clientY - d.y;
      const axis = d.axis ?? (Math.abs(dx) > Math.abs(dy) * 1.5 ? "x" : "y");
      if (axis !== "x") return;
      const speed = Math.abs(dx) / Math.max(1, Date.now() - d.at);
      const width = el.offsetWidth || window.innerWidth;
      if (
        Math.abs(dx) >= width * FLIP_RATIO ||
        (Math.abs(dx) >= FLIP_MIN_PX && speed >= FLIP_VELOCITY)
      )
        go(addDays(state.date, dx < 0 ? 1 : -1));
      else snapBack(el);
    },
    onTouchCancel() {
      drag.current = null;
      if (page.current) snapBack(page.current);
    },
  };
  // 次の日の画面は、めくった向きの反対側から入ってくる(CSS の @keyframes は機能の外にも効く名前になるので、JS で動かす)
  useEffect(() => {
    const el = page.current;
    if (enter === 0 || !el || reducedMotion() || typeof el.animate !== "function") return;
    el.animate(
      [
        { transform: pageTransform(enter * el.offsetWidth * 0.45, el.offsetWidth), opacity: 0 },
        { transform: "none", opacity: 1 },
      ],
      { duration: 260, easing: "cubic-bezier(0.2, 0.7, 0.2, 1)" },
    );
  }, [enter]);
  return { page, handlers, go };
}

function DateBar({
  state,
  onDate,
}: {
  state: DayState;
  onDate(date: string): void;
}) {
  return (
    <div className="meal-datebar">
      <button
        type="button"
        className="meal-datebar__step"
        aria-label="前の日"
        onClick={() => onDate(addDays(state.date, -1))}
      >
        ‹
      </button>
      <label className="meal-datebar__date">
        <span>{dayTitle(state.date, state.today)}</span>
        {/* 日付の文字を押すと、カレンダーが開く(入力欄は透明にして重ねる) */}
        <input
          type="date"
          className="meal-datebar__input"
          value={state.date}
          aria-label="日付を選ぶ"
          onChange={(e) => e.target.value && onDate(e.target.value)}
        />
      </label>
      <button
        type="button"
        className="meal-datebar__step"
        aria-label="次の日"
        onClick={() => onDate(addDays(state.date, 1))}
      >
        ›
      </button>
      {state.date !== state.today && (
        <button
          type="button"
          className="meal-datebar__today"
          onClick={() => onDate(state.today)}
        >
          今日へ
        </button>
      )}
    </div>
  );
}

/** 推定値の印(kalori の規約: 推定値は、推定と分かる表示が要る) */
export function EstimateMark({ entry }: { entry: Pick<Entry, "provenance"> }) {
  if (entry.provenance !== "estimate" && entry.provenance !== "mixed")
    return null;
  return (
    <span className="meal-estimate">
      {entry.provenance === "mixed" ? "一部推定" : "AI推定"}
    </span>
  );
}

/** 記録の1件。見出し(名前 基準量 (量%))と、カロリー・PFC の4つ。まとめて操作の間は、押すと選ぶ */
/**
 * 記録の1行(押すと記録の詳細)。左へ払うと「削除」が出て、最後まで払うとそのまま消す(swipeDelete.ts。2026-12-18)。
 * 行の上では、横に払っても日付はめくらない(data-noswipe)。
 */
function SwipeEntry({
  entry,
  href,
  body,
  open,
  onOpen,
  onDelete,
}: {
  entry: Entry;
  href: string;
  body: ReactNode;
  open: boolean;
  onOpen(open: boolean): void;
  onDelete(): void;
}) {
  const slide = useRef<HTMLDivElement>(null);
  useSwipeDelete(slide, { open, onOpen: () => onOpen(true), onClose: () => onOpen(false), onDelete });
  return (
    <li className="meal-swipe" data-noswipe>
      <button type="button" className="meal-swipe__delete" tabIndex={open ? 0 : -1} aria-label={`「${entry.name}」の記録を削除`} onClick={onDelete}>
        削除
      </button>
      <div ref={slide} className="meal-swipe__slide">
        {/* リンクを引っぱって動かす(ドラッグ)にならないように */}
        <Link className="meal-item" href={href} draggable={false}>
          {body}
        </Link>
      </div>
    </li>
  );
}

function EntryCard({
  entry,
  href,
  selected,
  onToggle,
  swipe,
}: {
  entry: Entry;
  href: string;
  selected?: boolean;
  onToggle?(): void;
  /** 払って消す(まとめて操作のときは無し) */
  swipe?: { open: boolean; onOpen(open: boolean): void; onDelete(): void };
}) {
  const n = entryNutrients(entry);
  const body = (
    <>
      <span className="meal-item__title">
        {entry.name} {entry.baseLabel} ({entry.ratio}%)
        <EstimateMark entry={entry} />
      </span>
      <span className="meal-item__grid">
        <span className="meal-item__cell">
          <span className="meal-item__label">カロリー</span>
          <span className="meal-item__value">{kcal(n.kcal)}kcal</span>
        </span>
        <span className="meal-item__cell">
          <span className="meal-item__label">たんぱく質</span>
          <span className="meal-item__value">{grams(n.protein)}g</span>
        </span>
        <span className="meal-item__cell">
          <span className="meal-item__label">脂質</span>
          <span className="meal-item__value">{grams(n.fat)}g</span>
        </span>
        <span className="meal-item__cell">
          <span className="meal-item__label">炭水化物</span>
          <span className="meal-item__value">{grams(n.carbs)}g</span>
        </span>
      </span>
    </>
  );
  if (onToggle) {
    return (
      <li>
        <button
          type="button"
          className={selected ? "meal-item meal-item--selected" : "meal-item"}
          aria-pressed={selected}
          onClick={onToggle}
        >
          <span className="meal-item__check" aria-hidden="true">
            {selected ? "✓" : ""}
          </span>
          {body}
        </button>
      </li>
    );
  }
  if (swipe) return <SwipeEntry entry={entry} href={href} body={body} {...swipe} />;
  return (
    <li>
      <Link className="meal-item" href={href}>
        {body}
      </Link>
    </li>
  );
}

function Sources({ entries }: { entries: Entry[] }) {
  const hasKalori = entries.some((e) => e.kind === "kalori");
  const hasMext = entries.some((e) => e.kind === "mext");
  const hasOff = entries.some((e) => e.kind === "off");
  if (!hasKalori && !hasMext && !hasOff) return null;
  return (
    <div className="meal-sources">
      {hasMext && (
        <p>
          食品成分表の値の出典:{" "}
          <a href={MEXT_SOURCE.url} target="_blank" rel="noopener noreferrer">
            {MEXT_SOURCE.title}
          </a>
          {MEXT_SOURCE.note}
        </p>
      )}
      {hasKalori && (
        <p>
          外食・コンビニの商品の出典:{" "}
          <a href={KALORI_SOURCE.url} target="_blank" rel="noopener noreferrer">
            {KALORI_SOURCE.title}
          </a>
          (「AI推定」の印は、推定値を含むもの。商品ページへのリンクは各記録の詳細にあります)
        </p>
      )}
      {hasOff && <OffSourceLine prefix="バーコードで登録した商品の値の出典" />}
    </div>
  );
}

export function DayView({
  apiFetch,
  state,
  featureId,
  error,
  onSelectPerson,
  onDate,
  onChanged,
}: Pick<FeatureScreenProps, "apiFetch"> & {
  state: DayState;
  featureId: string;
  error: string | null;
  onSelectPerson(id: number): void;
  onDate(date: string): void;
  onChanged(state: DayState): void;
}) {
  // まとめて操作: null なら通常の画面。選んだ記録の ID
  const [selected, setSelected] = useState<Set<number> | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // 左へ払って「削除」が出ている記録(1つだけ)
  const [openId, setOpenId] = useState<number | null>(null);
  const removeEntry = async (entry: Entry) => {
    setOpenId(null);
    try {
      const response = await apiFetch(`/entries/${entry.id}`, { method: "DELETE" });
      onChanged((await response.json()) as DayState);
      setNotice(`「${entry.name}」の記録を削除しました。`);
    } catch (e) {
      setNotice(`削除できませんでした: ${errorText(e)}`);
    }
  };
  const toggle = (ids: number[], on: boolean) => {
    if (!selected) return;
    const next = new Set(selected);
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    setSelected(next);
  };
  // SABU6 で記録の無い日は、取り込んだ1日の合計(スプレッドシート・ヘルスケア。2026-12-10)
  const imported = state.entries.length === 0 ? importedNutrients(state.health?.imported ?? undefined) : null;
  const intake = imported ?? sumEntries(state.entries);
  const person = state.people.find((p) => p.id === state.personId);
  const back = encodeURIComponent(
    dayHref(featureId, state.date, state.personId),
  );
  const goalHref = `/${featureId}/goal/?person=${state.personId}&back=${back}`;
  // 右下のボタン: 今の時刻に合う区分(その人が使っていない間食の区分なら「間食」)
  const nowSlot = slotForNow();
  const fabSlot = state.slots.some((s) => s.id === nowSlot) ? nowSlot : "snack";
  const flip = usePageFlip(state, onDate);
  // 消費カロリーの目安は1回だけ読み、栄養サマリーの収支と、下の筋トレ・維持カロリーで使う
  const energy = useEnergy(apiFetch, state.personId, state.date);
  return (
    <div className={state.people.length > 1 ? "meal-screen meal-screen--day meal-screen--tabs" : "meal-screen meal-screen--day"} {...flip.handlers}>
      <PersonTabs state={state} onSelect={onSelectPerson} />
      <div ref={flip.page} className="meal-page">
        <DateBar state={state} onDate={flip.go} />
        {error && (
          <p className="meal-error">
            最新の状態を読み込めませんでした: {error}
          </p>
        )}
        {state.date > state.today && (
          <p className="note meal-future">
            先取りの記録です({person?.isSelf ? "自分" : person?.name})
          </p>
        )}
        {state.review && <WeeklyReviewPanel lines={state.review.lines} />}
        <Summary
          intake={intake}
          goal={state.goal}
          goalHref={goalHref}
          badge={goalBadge(state)}
          relaxed={state.dayMode?.mode === "free"}
          weekAverage={state.weekAverage}
          balance={<EnergyBalance energy={energy} intake={intake.kcal} isToday={state.date === state.today} />}
        />
        <HealthNote state={state} apiFetch={apiFetch} onChanged={onChanged} />
        <Saburo state={state} />
        {notice && (
          <p className="message meal-notice" role="status">
            {notice}
          </p>
        )}
        {state.entries.length > 0 && (
          <div className="meal-bulk-toggle">
            {selected ? (
              <span className="note">
                記録を選んでください(区分の「全選択」でまとめて選べます)
              </span>
            ) : (
              <span />
            )}
            <button
              type="button"
              className="meal-link-button"
              onClick={() => {
                setNotice(null);
                setSelected(selected ? null : new Set());
              }}
            >
              {selected ? "やめる" : "まとめて操作"}
            </button>
          </div>
        )}
        {state.slots.map((slot) => {
          const entries = state.entries.filter((e) => e.slot === slot.id);
          const total = sumEntries(entries);
          const allOn =
            !!selected &&
            entries.length > 0 &&
            entries.every((e) => selected.has(e.id));
          return (
            <section
              key={slot.id}
              id={slotAnchor(slot.id)}
              className={`meal-slot meal-slot--${slot.id}`}
              aria-label={slot.label}
            >
              <div className="meal-slot__band">
                <SlotIcon slot={slot.id} />
                <h2 className="meal-slot__title">{slot.label}</h2>
                <span className="meal-slot__count">{entries.length}品</span>
                {selected ? (
                  <button
                    type="button"
                    className="meal-slot__record"
                    disabled={entries.length === 0}
                    aria-pressed={allOn}
                    onClick={() =>
                      toggle(
                        entries.map((e) => e.id),
                        !allOn,
                      )
                    }
                  >
                    {allOn ? "全解除" : "全選択"}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="meal-slot__record"
                    aria-label={`${slot.label}を記録`}
                    onClick={() =>
                      navigate(
                        addHref(featureId, state.personId, state.date, slot.id),
                      )
                    }
                  >
                    記録
                  </button>
                )}
                {/* カロリーの下に PFC のグラム数(帯が狭いので 1g 単位。2026-12-23 ユーザー指定) */}
                <span className="meal-slot__totals">
                  <span className="meal-slot__kcal">{kcal(total.kcal)}kcal</span>
                  <span className="meal-slot__pfc">
                    P {Math.round(total.protein)}g ・ F {Math.round(total.fat)}g ・ C {Math.round(total.carbs)}g
                  </span>
                </span>
              </div>
              {entries.length > 0 && (
                <ul className="meal-items">
                  {entries.map((e) => (
                    <EntryCard
                      key={e.id}
                      entry={e}
                      href={`/${featureId}/entry/${e.id}/`}
                      selected={selected?.has(e.id)}
                      onToggle={
                        selected
                          ? () => toggle([e.id], !selected.has(e.id))
                          : undefined
                      }
                      swipe={{
                        open: openId === e.id,
                        onOpen: (open) => setOpenId(open ? e.id : openId === e.id ? null : openId),
                        onDelete: () => void removeEntry(e),
                      }}
                    />
                  ))}
                </ul>
              )}
            </section>
          );
        })}
        <EnergyPanel
          energy={energy}
          apiFetch={apiFetch}
          featureId={featureId}
          personId={state.personId}
          date={state.date}
          today={state.today}
          goalHref={goalHref}
          weightHref={`/${featureId}/weight/?person=${state.personId}&back=${back}`}
        />
        <Link
          className="panel meal-weight-link"
          href={`/${featureId}/weight/?person=${state.personId}&back=${back}`}
        >
          <span>体重とグラフ</span>
          <span aria-hidden="true">›</span>
        </Link>
        <DayModePanel
          key={`${state.date}-${state.personId}-${state.dayMode?.mode ?? ""}`}
          apiFetch={apiFetch}
          state={state}
          onChanged={onChanged}
        />
        <Sources entries={state.entries} />
      </div>
      {selected ? (
        <BulkBar
          apiFetch={apiFetch}
          state={state}
          entries={state.entries.filter((e) => selected.has(e.id))}
          onDone={(message, next) => {
            setSelected(null);
            setNotice(message);
            if (next) onChanged(next);
          }}
        />
      ) : (
        <button
          type="button"
          className="meal-fab"
          onClick={() =>
            navigate(addHref(featureId, state.personId, state.date, fabSlot))
          }
        >
          <span className="meal-fab__plus" aria-hidden="true">
            ＋
          </span>
          食事を記録
        </button>
      )}
    </div>
  );
}

/** ヘルスケアに書いた日時(「12/13 20:05」) */
const sentWhen = (iso: string) =>
  new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso));

/**
 * ヘルスケアとのやりとり(2026-12-10): 取り込んだ合計(読むだけ)と、ヘルスケアに書いたあとの直しの知らせ。
 * 2026-12-13(ユーザー指定): 書いた日には「書いた覚えを取り消す」を出す(ショートカットの設定の誤りなどで、正しく書けなかった日を書き直せるように)。
 */
function HealthNote({ state, apiFetch, onChanged }: { state: DayState } & Pick<FeatureScreenProps, "apiFetch"> & { onChanged(state: DayState): void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 古い版が保存した1日の状態には health が無い(読み直すまでのあいだ、何も出さない)
  if (!state.health) return null;
  const { imported, sent, exportFrom } = state.health;
  const shown = imported && imported.kcal !== null ? imported : null;
  const used = state.entries.length === 0;
  // 今すぐヘルスケアに書く(自分の、終わった日で、まだ書いていない日。2日後の朝を待たずに書きたいとき。ユーザー指定)
  const self = state.people.find((p) => p.id === state.personId)?.isSelf ?? false;
  const canSend = self && !sent && !used && exportFrom !== null && exportOneProblem(state.date, state.today, exportFrom) === null;
  const canUndo = self && !!sent;
  if (!shown && !canUndo && !canSend) return null;
  const undo = async () => {
    if (
      !window.confirm(
        "この日をヘルスケアに書いた覚えを取り消して、もう一度書けるようにします。\n\nヘルスケアに書いた値は消えません。正しく書けていなかった値は、先にヘルスケアのアプリで消してください(消さずにもう一度書くと、二重になります)。\n\n取り消しますか?",
      )
    )
      return;
    setBusy(true);
    setError(null);
    try {
      const response = await apiFetch(`/health/sent?date=${state.date}`, { method: "DELETE" });
      onChanged((await response.json()) as DayState);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="panel meal-health" aria-label="ヘルスケアの食事のデータ">
      {shown && (
        <div className={used ? "meal-health__row" : "meal-health__row meal-health__row--unused"}>
          <div className="meal-health__head">
            <span className="meal-health__title">取り込んだ1日の合計</span>
            <strong>{kcal(shown.kcal!)} kcal</strong>
          </div>
          <p className="meal-health__pfc">
            P {grams(shown.protein ?? 0)} ・ F {grams(shown.fat ?? 0)} ・ C {grams(shown.carbs ?? 0)}
          </p>
          <p className="note">
            {used
              ? "カロミルなどで記録してきた1日の合計です。この日の合計として、上のまとめ・グラフ・推定に使っています(読むだけ。直すときは、この日を SABU6 で記録してください)"
              : "この日は SABU6 の記録を使っています(取り込んだ合計は参考)"}
          </p>
        </div>
      )}
      {canSend && (
        <div className="meal-health__send">
          <button type="button" className="button--secondary button--small" onClick={() => window.location.assign(exportShortcutUrl(state.date))}>
            今すぐヘルスケアに書く
          </button>
          <p className="note">
            {state.date > addDays(state.today, -EXPORT_DELAY_DAYS)
              ? `ふだんは、この日が終わって${EXPORT_DELAY_DAYS}日後の朝に書きます。`
              : "この日は、まだヘルスケアに書いていません(毎朝の自動の実行が動けば、そこで書きます)。"}
            押すと iPhone のショートカット「{EXPORT_SHORTCUT_NAME}」が動き、この日の合計を書きます(書いた日は覚えるので、もう一度書くことはありません)。
          </p>
        </div>
      )}
      {sent && sent.gap !== null && (
        <p className="message meal-health__gap">
          ヘルスケアに書いたあとで直しています。ヘルスケアの値は {kcal(sent.kcal)} kcal で、今の合計より {kcal(Math.abs(sent.gap))} kcal
          {sent.gap > 0 ? "多い" : "少ない"}です(ヘルスケアには一度しか書きません。合わせるときは、ヘルスケアのアプリで直してください)
        </p>
      )}
      {canUndo && sent && (
        <div className="meal-health__sent">
          <p className="note">
            ヘルスケアに書いた日です({sentWhen(sent.sentAt)} ・ {kcal(sent.kcal)} kcal)。
          </p>
          <button type="button" className="meal-link-button" disabled={busy} onClick={() => void undo()}>
            書いた覚えを取り消す
          </button>
        </div>
      )}
      {error && <p className="message message--error">{error}</p>}
    </section>
  );
}
