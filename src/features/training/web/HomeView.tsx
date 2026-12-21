/**
 * 筋トレ記録のホーム。
 * 並びは今のアプリ(筋トレMEMO)のホームと同じにする(ユーザー指定 2026-12-16。色は真似なくてよい)。
 * - 上の帯: 左に月のカレンダー(前後の月の日も薄く出す)。右に負荷量(今週・週ごとの棒・その月の合計)と、その月とこれまでの日数
 *   (はじめは右に負荷量の3枚、日数はカレンダーの下だった。PR #94・#95 で今の形に)
 * - 上の帯を左右に払うと、月をめくる(2026-12-17 ユーザー依頼)。「負荷量 / 28日間」は、表示している月の負荷量に変えた(同じ日のユーザー依頼)
 * - 「今日のトレーニング追加」のボタン。下のその日を前の日にめくっているときは「12月16日(水)のトレーニングを登録」にして、その日に入れる
 *   (2026-12-17 ユーザー依頼)
 * - その下に、その日のトレーニング(合計と種目ごとのセット・RM)。左右のスワイプで前の記録へめくる(DayPager。2026-12-16 ユーザー依頼)
 * - 月の見出しを押すと、部位ごとのカレンダー(HistoryView)
 * 2026-12-17(PR #91。段階6・7): 負荷量の下に「さぶろー何頭分」、これまでの下に富士山換算(乗り物の換算の代わり。メモの決定)。
 * 2026-12-17(PR #92): 富士山は分かりにくいので、これまでもさぶろー何頭分に(ユーザー決定)。
 *   リンクの行に「分析」「定点写真」を足し、今の期(減量期 3週目など)と大会までの日数を出す
 * 2026-12-17(PR #93。ユーザー依頼): 部位の状況(目標のある部位ごとの、7日間のセット数と目標・何日前・そろそろ)を足した。
 *   そのぶん、カレンダーは月の最後の日を含む週まで(翌月の2週目は出さない)、週ごとの負荷量は4週前まで(5週前をやめた)。
 *   今の期には何日目かも添える(「増量期 19週目(127日目)」)
 * 2026-12-18(PR #94。ユーザー依頼): 上の帯をコンパクトに。負荷量は「今週」と「その月」の2枚にし、「これまで」と「7日間」をやめた
 * 2026-12-18(PR #95。ユーザー依頼): 月の負荷量は今週の枠の一番下に小さく(さぶろー換算なし)。月とこれまでの日数は右側へ移し、
 *   「12月は 13日間」の書き方に。左はカレンダーだけにして、帯の高さを詰めた
 */
import { isSelfSelected } from "./person";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { Link } from "../../../core/web/feature-api";
import { DEFAULT_CATALOG, partCharges, type Catalog } from "../shared/catalog";
import type { HomeState } from "../shared/types";
import { useCatalog } from "./catalog";
import { DayPager } from "./DayPager";
import { saburoLabel } from "../shared/analysis";
import { phaseText } from "./AnalysisView";
import { ChargeRows } from "./SelectView";
import { addLabel, calendarCells, continueLabel, tons } from "./format";
import { flipIn, flipOut, reducedMotion, snapBack, usePageSwipe, type FlipDir } from "./pageSwipe";

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];

function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function Calendar({ state, featureId, onMonth }: { state: HomeState; featureId: string; onMonth(dir: FlipDir): void }) {
  const [y, m] = state.month.split("-").map(Number) as [number, number];
  const trained = new Set(state.trainedDates);
  return (
    <section className="training-cal" aria-label="カレンダー">
      <div className="training-cal__head">
        <button type="button" className="training-cal__nav" onClick={() => onMonth(-1)} aria-label="前の月">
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
          onClick={() => onMonth(1)}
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
    </section>
  );
}

/**
 * 右側(PR #95。ユーザー依頼): 負荷量は「今週」の1枚にし、週ごとの棒の下に表示している月の合計を小さく添える
 * (月はさぶろー換算なし)。その下に、カレンダーの下にあった日数を移し、「12月は 13日間」のように日数と分かる書き方にする。
 */
function Loads({ state }: { state: HomeState }) {
  const max = Math.max(1, ...state.weeks.map((w) => w.load));
  const week = state.weeks[0]?.load ?? 0;
  const m = Number(state.month.slice(5));
  return (
    <div className="training-loadcards">
      <section className="training-loadcard">
        <h3>負荷量 / 今週</h3>
        <strong>{tons(week)}</strong>
        <small className="training-loadcard__sub">{saburoLabel(week, state.saburoKg)}</small>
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
        <p className="training-loadcard__month">
          <span>{m}月の合計</span>
          <b>{tons(state.loadMonth)}</b>
        </p>
      </section>
      <div className="training-days">
        <p>
          <span>{m}月は</span>
          <strong>{state.monthDays}</strong>
          <span>日間</span>
        </p>
        <p>
          <span>これまで</span>
          <strong>{state.totalDays}</strong>
          <span>日間</span>
        </p>
      </div>
    </div>
  );
}

/**
 * 月をめくる(上の色の帯を払う・‹ › のボタン)。動きはその日のめくりと同じ(pageSwipe.ts)。
 * 読んだ月はとっておき、前の月は先に読んでおく(めくったとき、すぐ出るように)。
 */
function useMonths(apiFetch: ApiFetch, hero: RefObject<HTMLElement | null>) {
  const [month, setMonth] = useState<string | null>(null);
  const [homes, setHomes] = useState<Map<string, HomeState>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const last = useRef<HomeState | null>(null);
  const enter = useRef<FlipDir | 0>(0);
  const busy = useRef(false);

  // 読んだ月(effect の依存に入れると、先読みのたびに読み直すので ref でも持つ)
  const loaded = useRef(homes);
  loaded.current = homes;

  const fetchHome = useCallback(
    (m: string | null) =>
      apiFetch(m ? `/home?month=${m}` : "/home")
        .then((r) => r.json() as Promise<HomeState>)
        .then((s) => {
          setHomes((prev) => new Map(prev).set(s.month, s));
          return s;
        }),
    [apiFetch],
  );

  useEffect(() => {
    if (month !== null && loaded.current.has(month)) return;
    let alive = true;
    setError(null);
    fetchHome(month)
      // 最初は今月(サーバーの今日)を読み、その月を表示中にする
      .then((s) => alive && month === null && setMonth(s.month))
      .catch((e: unknown) => {
        if (!alive) return;
        setError(e instanceof Error ? e.message : String(e));
        busy.current = false;
        if (hero.current) snapBack(hero.current);
        // 読めなかった月から、出ている月に戻す(もう一度めくれるように)
        if (month !== null && last.current) setMonth(last.current.month);
      });
    return () => {
      alive = false;
    };
  }, [month, fetchHome, hero]);

  const state = (month ? homes.get(month) : undefined) ?? last.current;
  if (state) last.current = state;
  const current = state?.today.slice(0, 7) ?? null;

  const prevMonth = state ? shiftMonth(state.month, -1) : null;
  useEffect(() => {
    if (prevMonth && !loaded.current.has(prevMonth)) fetchHome(prevMonth).catch(() => undefined);
  }, [prevMonth, fetchHome]);

  const can = (dir: FlipDir) => Boolean(state && current && (dir < 0 || state.month < current));
  const go = (dir: FlipDir) => {
    if (busy.current || !state) return;
    const el = hero.current;
    if (!can(dir)) {
      if (el) snapBack(el);
      return;
    }
    const to = shiftMonth(state.month, dir);
    if (!el || reducedMotion()) {
      setMonth(to);
      return;
    }
    busy.current = true;
    enter.current = dir;
    flipOut(el, dir, () => setMonth(to), () => busy.current);
  };

  // 次の月が出たら、めくった向きの反対側から入れる
  const shown = state?.month ?? null;
  useEffect(() => {
    const el = hero.current;
    const dir = enter.current;
    if (!shown || !el || dir === 0) return;
    enter.current = 0;
    busy.current = false;
    flipIn(el, dir);
  }, [shown, hero]);

  usePageSwipe({ root: hero, page: hero, can, go, busy: () => busy.current, ignore: ".training-share", ready: state !== null });
  return { state, error, go };
}

type ApiFetch = (path: string, init?: RequestInit) => Promise<Response>;

/** 部位の状況(PR #93。ユーザー依頼)。今日までの7日間で数える。目標は設定の「部位の目標」 */
function PartStatus({ state, catalog, featureId }: { state: HomeState; catalog: Catalog; featureId: string }) {
  const charges = partCharges(catalog, state.today, state.weekSets, state.lastDates);
  if (charges.length === 0) return null;
  const due = charges.filter((c) => c.due).length;
  return (
    <section className="training-status" aria-label="部位の状況">
      <div className="training-status__head">
        <h3>部位の状況</h3>
        <span className="note">
          7日間のセット数{due > 0 && `・そろそろ ${due}`}
        </span>
        <Link href={`/${featureId}/settings/`} className="training-status__edit">
          目標 ›
        </Link>
      </div>
      <ChargeRows charges={charges} withAgo />
    </section>
  );
}

export function HomeView({ apiFetch, featureId }: { apiFetch: ApiFetch; featureId: string }) {
  const catalog = useCatalog(apiFetch).catalog ?? DEFAULT_CATALOG;
  // ホームの画面のどこから払っても、下のその日のトレーニングがめくれる(2026-12-17 ユーザー依頼)。上の色の帯は月をめくる
  const screen = useRef<HTMLDivElement>(null);
  const hero = useRef<HTMLDivElement>(null);
  const { state, error, go } = useMonths(apiFetch, hero);
  const [pagerDate, setPagerDate] = useState<string | null>(null);

  if (!state) return error ? <p className="message message--error">{error}</p> : <p className="message">読み込み中…</p>;
  // 下のページが今日のとき: 0時をまたいで続けているなら、前の日に足す(2026-12-17)
  const onToday = !pagerDate || pagerDate === state.today;
  const continuing = onToday && state.activeDate !== state.today;
  const target = onToday ? state.activeDate : pagerDate;
  return (
    <div ref={screen} className="training-screen training-screen--home">
      <div ref={hero} className="training-hero">
        <Calendar state={state} featureId={featureId} onMonth={go} />
        <Loads state={state} />
      </div>
      {error && <p className="message message--error">{error}</p>}
      <div className="training-home__links">
        {(() => {
          const now = phaseText(state.phase);
          const days = state.phase.daysToContest;
          if (!now && days === null) return <span />;
          return (
            <span className="training-home__phase">
              {now}
              {now && days !== null && "・"}
              {days !== null && `${state.phase.contestName || "大会"}まで${days}日`}
            </span>
          );
        })()}
        <span className="training-home__linkrow">
          <Link href={`/${featureId}/analysis/`} className="training-home__history">
            分析 ›
          </Link>
          {/* 定点写真は本人だけ(2026-12-19) */}
          {isSelfSelected() && (
            <Link href={`/${featureId}/photos/`} className="training-home__history">
              写真 ›
            </Link>
          )}
          <Link href={`/${featureId}/history/?month=${state.month}`} className="training-home__history">
            部位ごと ›
          </Link>
        </span>
      </div>
      <PartStatus state={state} catalog={catalog} featureId={featureId} />
      <Link
        href={`/${featureId}/day/${target}/select/`}
        className={onToday ? "training-start" : "training-start training-start--past"}
      >
        {continuing ? continueLabel(state.activeDate) : addLabel(target, state.today)}
      </Link>
      <DayPager apiFetch={apiFetch} featureId={featureId} today={state.today} catalog={catalog} swipeRoot={screen} onDate={setPagerDate} />
    </div>
  );
}
