/**
 * 体重とグラフの画面の、期間の切り替えとグラフ(2026-12-10)。
 * - 期間: 1週間・1か月・3か月・6か月(1日ずつ)、1年(1週ずつ)、3年(1か月ずつ)。区切り方は shared/trend.ts。
 * - 横にスクロールすると、1期間ずつ過去にさかのぼる(いちばん古い記録の期間まで)。ページの端でぴたりと止まる。
 *   ‹ › のボタンでも動かせる。読み込むのは、見ているページと、その両隣だけ。
 * - グラフの上に、見ているページのまとめ(平均摂取・体重の変化・平均歩数)と、押した区切りの値を出す。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { featureSettingsPath } from "../../../core/shared/feature";
import { BarChart, LineChart, Link, type FeatureScreenProps } from "../../../core/web/feature-api";
import { STEPS_SOURCE_URL } from "../shared/activity";
import { dayNumber } from "../shared/analysis";
import {
  bucketize,
  DEFAULT_TREND_PERIOD,
  pageBuckets,
  pageCount,
  summarize,
  TREND_PERIODS,
  trendPeriod,
  type TrendBucket,
  type TrendPeriod,
  type TrendPeriodId,
} from "../shared/trend";
import type { TrendDay } from "../shared/types";
import { errorText, kcal } from "./format";

interface Trend {
  from: string;
  to: string;
  today: string;
  earliest: string | null;
  days: TrendDay[];
  goalKcal: number | null;
  stepsGoal: number;
}

const kg = (v: number) => (Math.round(v * 10) / 10).toFixed(1);
const stepsText = (n: number) => `${Math.round(n).toLocaleString("ja-JP")} 歩`;
const md = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
const ymd = (date: string) => `${date.slice(0, 4)}/${md(date)}`;

/** 区切りの名前(押したときに出す) */
function bucketName(period: TrendPeriod, b: TrendBucket): string {
  if (period.unit === "day") return md(b.from);
  if (period.unit === "month") return `${b.from.slice(0, 4)}年${Number(b.from.slice(5, 7))}月`;
  return `${md(b.from)}〜${md(b.to)}`;
}

function rangeText(buckets: readonly TrendBucket[], today: string): string {
  const from = buckets[0]!.from;
  const to = buckets.at(-1)!.to;
  if (to === today) return `${ymd(from)}〜今日`;
  return from.slice(0, 4) === to.slice(0, 4) ? `${ymd(from)}〜${md(to)}` : `${ymd(from)}〜${ymd(to)}`;
}

function todayJst(): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(new Date());
}

function Stat({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="meal-stats__item">
      <span className="meal-stats__label">{label}</span>
      <strong className="meal-stats__value">{value}</strong>
      <span className="meal-stats__note">{note}</span>
    </div>
  );
}

/** 1ページ分のグラフ(摂取カロリー・体重・歩数) */
function PageCharts({
  period,
  buckets,
  trend,
  today,
  selected,
  onSelect,
}: {
  period: TrendPeriod;
  buckets: readonly TrendBucket[];
  trend: Trend;
  today: string;
  selected: number | null;
  onSelect(i: number | null): void;
}) {
  const points = bucketize(trend.days, buckets, today);
  const labels = buckets.map((b) => b.label);
  const partial = points.map((p) => p.partial);
  const daily = period.unit === "day";
  const common = { labels, selected, onSelect };
  const weightPoints = points.flatMap((p, i) => (p.weight === null ? [] : [{ x: i + 0.5, y: p.weight }]));
  return (
    <>
      <BarChart
        {...common}
        title={daily ? "摂取カロリー(kcal)" : "摂取カロリー(kcal・1日の平均)"}
        values={points.map((p) => p.kcal)}
        partial={partial}
        reference={trend.goalKcal !== null ? { value: trend.goalKcal, label: `目標 ${kcal(trend.goalKcal)}` } : null}
        format={(v) => `${kcal(v)} kcal`}
        tick={(v) => String(Math.round(v))}
      />
      <LineChart
        {...common}
        title={daily ? "体重(kg。その日いちばん早い時刻の値)" : "体重(kg・平均)"}
        points={weightPoints}
        format={kg}
        valueAt={(i) => {
          const w = points[i]?.weight;
          return w === null || w === undefined ? null : `${kg(w)} kg`;
        }}
      />
      <div className="meal-steps-chart">
        <BarChart
          {...common}
          title={daily ? "歩数" : "歩数(1日の平均)"}
          values={points.map((p) => p.steps)}
          partial={partial}
          reference={{ value: trend.stepsGoal, label: `目安 ${trend.stepsGoal.toLocaleString("ja-JP")}` }}
          format={stepsText}
          tick={(v) => (v >= 1000 ? `${Math.round(v / 1000)}千` : String(Math.round(v)))}
        />
      </div>
    </>
  );
}

export function TrendPager({
  apiFetch,
  featureId,
  personId,
  isSelf,
  reloadKey,
  onRange,
}: Pick<FeatureScreenProps, "apiFetch"> & {
  featureId: string;
  personId: number;
  isSelf: boolean;
  /** 体重を入れたり消したりしたら、読み直す */
  reloadKey: number;
  /** 見ているページの期間(体重の記録の一覧に使う) */
  onRange(range: { from: string; to: string }): void;
}) {
  const [periodId, setPeriodId] = useState<TrendPeriodId>(DEFAULT_TREND_PERIOD);
  const period = trendPeriod(periodId);
  const [today] = useState(todayJst);
  const [pages, setPages] = useState<Record<number, Trend>>({});
  const [current, setCurrent] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const loading = useRef(new Set<number>());

  const bucketsOf = useCallback((page: number) => pageBuckets(period, today, page), [period, today]);

  // 期間・人・記録が変わったら、最初(今日までのページ)から読み直す
  useEffect(() => {
    setPages({});
    setCurrent(0);
    setSelected(null);
    loading.current = new Set();
    if (scroller.current) scroller.current.scrollLeft = 0;
  }, [periodId, personId, reloadKey]);

  const load = useCallback(
    async (page: number) => {
      if (page < 0 || loading.current.has(page)) return;
      loading.current.add(page);
      const buckets = bucketsOf(page);
      const from = buckets[0]!.from;
      const to = buckets.at(-1)!.to;
      try {
        const response = await apiFetch(`/trend?person=${personId}&days=${dayNumber(to) - dayNumber(from) + 1}&to=${to}`);
        const trend = (await response.json()) as Trend;
        setPages((p) => ({ ...p, [page]: trend }));
        setError(null);
      } catch (e) {
        loading.current.delete(page);
        setError(errorText(e));
      }
    },
    [apiFetch, bucketsOf, personId],
  );

  const first = pages[0];
  const count = first ? pageCount(period, today, first.earliest) : 1;

  // 見ているページと、両隣を読む
  useEffect(() => {
    for (const p of [current, current + 1, current - 1]) if (p >= 0 && p < count && !pages[p]) void load(p);
  }, [current, count, pages, load]);

  const buckets = useMemo(() => bucketsOf(current), [bucketsOf, current]);
  useEffect(() => {
    onRange({ from: buckets[0]!.from, to: buckets.at(-1)!.to });
  }, [buckets, onRange]);

  // 横のスクロール(右から左へ過去にさかのぼる)。右端が今日までのページ
  const onScroll = () => {
    const el = scroller.current;
    if (!el || el.clientWidth === 0) return;
    const page = Math.round(Math.abs(el.scrollLeft) / el.clientWidth);
    if (page !== current) {
      setCurrent(page);
      setSelected(null);
    }
  };
  const go = (page: number) => {
    const el = scroller.current;
    if (!el || page < 0 || page >= count) return;
    // 右から左へ並べている(direction: rtl)ので、過去ほど scrollLeft が負に大きい
    el.scrollTo({ left: -page * el.clientWidth, behavior: "smooth" });
  };

  const trend = pages[current];
  const summary = trend ? summarize(trend.days, buckets[0]!.from, buckets.at(-1)!.to, today) : null;
  const sel = selected !== null ? buckets[selected] : undefined;
  const selPoint = sel && trend ? bucketize(trend.days, [sel], today)[0] : undefined;
  const daily = period.unit === "day";
  const noSteps = trend ? trend.days.every((d) => d.steps === null) : false;

  return (
    <>
      <div className="meal-segment" role="tablist" aria-label="期間">
        {TREND_PERIODS.map((p) => (
          <button
            key={p.id}
            type="button"
            role="tab"
            aria-selected={periodId === p.id}
            className={periodId === p.id ? "meal-segment__item meal-segment__item--on" : "meal-segment__item"}
            onClick={() => setPeriodId(p.id)}
          >
            {p.label}
          </button>
        ))}
      </div>
      <div className="meal-pager__nav">
        <button type="button" className="meal-pager__step" aria-label="前の期間" disabled={current >= count - 1} onClick={() => go(current + 1)}>
          ‹
        </button>
        <span className="meal-pager__range">
          {rangeText(buckets, today)}
        </span>
        <button type="button" className="meal-pager__step" aria-label="次の期間" disabled={current === 0} onClick={() => go(current - 1)}>
          ›
        </button>
      </div>
      {summary ? (
        <div className="meal-stats" aria-label="期間のまとめ">
          <Stat label="平均摂取" value={summary.kcalAvg !== null ? `${kcal(summary.kcalAvg)} kcal` : "—"} note={summary.kcalDays > 0 ? `記録した${summary.kcalDays}日の平均` : "記録なし"} />
          <Stat
            label="体重の変化"
            value={summary.weightChange ? `${summary.weightChange.kg > 0 ? "+" : summary.weightChange.kg < 0 ? "−" : "±"}${kg(Math.abs(summary.weightChange.kg))} kg` : "—"}
            note={summary.weightChange ? `${md(summary.weightChange.from)}→${md(summary.weightChange.to)}` : "記録が2日分要ります"}
          />
          <Stat label="平均歩数" value={summary.stepsAvg !== null ? stepsText(summary.stepsAvg) : "—"} note={summary.stepsDays > 0 ? `${summary.stepsDays}日の平均` : "記録なし"} />
        </div>
      ) : (
        <div className="meal-stats meal-stats--loading" aria-busy="true" />
      )}
      <p className="meal-weight__selected" aria-live="polite">
        {sel && selPoint
          ? [
              bucketName(period, sel) + (selPoint.partial ? "(途中)" : ""),
              selPoint.kcal !== null ? `${kcal(selPoint.kcal)} kcal${daily ? `(${selPoint.entries}件)` : `(${selPoint.entries}日の平均)`}` : "食事の記録なし",
              selPoint.weight !== null ? `${kg(selPoint.weight)} kg` : "体重なし",
              selPoint.steps !== null ? stepsText(selPoint.steps) : "歩数なし",
            ].join(" ・ ")
          : count > 1
            ? "グラフを押すと、その日の値が出ます。横にスクロールすると、過去にさかのぼります"
            : "グラフを押すと、その日の値が出ます"}
      </p>
      {error && <p className="message message--error">{error}</p>}
      <div className="meal-pager" ref={scroller} onScroll={onScroll}>
        {Array.from({ length: count }, (_, page) => (
          <div key={`${periodId}-${page}`} className="meal-pager__page" aria-hidden={page !== current}>
            {Math.abs(page - current) <= 1 && pages[page] ? (
              <PageCharts
                period={period}
                buckets={bucketsOf(page)}
                trend={pages[page]!}
                today={today}
                selected={page === current ? selected : null}
                onSelect={setSelected}
              />
            ) : (
              <p className="note">読み込み中…</p>
            )}
          </div>
        ))}
      </div>
      {trend && noSteps ? (
        <p className="note">
          この期間の歩数はありません。{isSelf ? <Link href={featureSettingsPath(featureId)}>ショートカットの設定</Link> : "歩数は本人のショートカットから届きます。"}
        </p>
      ) : (
        <p className="note">
          歩数の目安は「健康づくりのための身体活動・運動ガイド2023」(成人 1日 8,000 歩以上・65歳以上 6,000 歩以上。
          <a href={STEPS_SOURCE_URL} target="_blank" rel="noreferrer">
            厚生労働省
          </a>
          )。今日を含む棒は途中の値なので薄く出し、平均には今日を入れません。
        </p>
      )}
    </>
  );
}
