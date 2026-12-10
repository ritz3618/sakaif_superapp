/**
 * 体重とグラフの画面の、期間の切り替えとグラフ(2026-12-10。地続きのグラフに作り直した。ユーザー指定)。
 * - いちばん古い記録から今日までを1本のグラフにつなげ、横にスクロールして過去にさかのぼる(ページで区切らない)。
 *   最初は右端(今日)を見せる。‹ › のボタンは1画面分ずつ動かす。
 * - 期間(1週間〜3年)は「1画面に何区切り出すか」。1年は1週ずつ、3年は1か月ずつ(区切り方は shared/trend.ts)。
 *   期間を変えても、見ていた右端の日付はそのまま。
 * - 摂取カロリー・体重・歩数の3つを、同じ横軸で縦に並べる。縦軸の目盛りは左に固定し、スクロールが止まったら
 *   見えている範囲に合わせて付け直す。
 * - 描くのは見えている画面と、その両隣の画面の分だけ(長い期間でも重くしないため)。
 *   データはサーバーから TREND_MAX_DAYS 日ずつ、要る分だけ読む。
 * - グラフの上に、見えている範囲のまとめ(平均摂取・体重の変化・平均歩数)と、押した区切りの値を出す。
 */
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { featureSettingsPath } from "../../../core/shared/feature";
import { Link, type FeatureScreenProps } from "../../../core/web/feature-api";
import { STEPS_SOURCE_URL } from "../shared/activity";
import {
  bucketPoint,
  chunkRange,
  chunksFor,
  DEFAULT_TREND_PERIOD,
  summarize,
  tickStep,
  timelineBuckets,
  TREND_MAX_DAYS,
  TREND_PERIODS,
  trendPeriod,
  type TrendBucket,
  type TrendPeriod,
  type TrendPeriodId,
  type TrendPoint,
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

interface Meta {
  earliest: string | null;
  goalKcal: number | null;
  stepsGoal: number;
}

/** 形(px)。左の縦軸の幅、グラフ1つの見出しと高さ、グラフの間、下の日付 */
const AXIS_W = 40;
const TITLE_H = 20;
const PLOT_H = 104;
const GAP = 10;
const X_H = 18;
const BAND_H = TITLE_H + PLOT_H + GAP;
const HEIGHT = BAND_H * 3 - GAP + X_H;
const plotTop = (band: number) => band * BAND_H + TITLE_H;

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

function rangeText(from: string, to: string, today: string): string {
  if (to === today) return `${ymd(from)}〜今日`;
  return from.slice(0, 4) === to.slice(0, 4) ? `${ymd(from)}〜${md(to)}` : `${ymd(from)}〜${ymd(to)}`;
}

function todayJst(): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(new Date());
}

/** 縦軸の、きりのよい目盛り(lo〜hi を3つほどに分ける) */
function niceScale(lo: number, hi: number): { lo: number; hi: number; ticks: number[] } {
  if (!(hi > lo)) hi = lo + 1;
  const raw = (hi - lo) / 3;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw)!;
  const a = Math.floor(lo / step + 1e-9) * step;
  const b = Math.ceil(hi / step - 1e-9) * step;
  const ticks: number[] = [];
  for (let v = a; v <= b + step / 2; v += step) ticks.push(Math.round(v * 1000) / 1000);
  return { lo: a, hi: b, ticks };
}

interface Scales {
  kcal: { lo: number; hi: number; ticks: number[] };
  weight: { lo: number; hi: number; ticks: number[] } | null;
  steps: { lo: number; hi: number; ticks: number[] };
}

/** 見えている範囲の値から、3つのグラフの縦軸を決める */
function scalesOf(points: readonly TrendPoint[], fallback: readonly TrendPoint[], meta: Meta | null): Scales {
  const max = (values: (number | null)[], extra: number | null, none: number) => {
    const xs = values.filter((v): v is number => v !== null);
    if (extra !== null) xs.push(extra);
    return xs.length > 0 ? Math.max(...xs) : none;
  };
  const kcalHi = max(
    points.map((p) => p.kcal),
    meta?.goalKcal ?? null,
    2000,
  );
  const stepsHi = max(
    points.map((p) => p.steps),
    meta?.stepsGoal ?? null,
    8000,
  );
  let weights = points.flatMap((p) => (p.weight === null ? [] : [p.weight]));
  if (weights.length === 0) weights = fallback.flatMap((p) => (p.weight === null ? [] : [p.weight]));
  let weight: Scales["weight"] = null;
  if (weights.length > 0) {
    const lo = Math.min(...weights);
    const hi = Math.max(...weights);
    const pad = Math.max(0.5, (hi - lo) * 0.15);
    weight = niceScale(lo - pad, hi + pad);
  }
  return { kcal: niceScale(0, kcalHi * 1.08), weight, steps: niceScale(0, stepsHi * 1.08) };
}

const yOf = (band: number, scale: { lo: number; hi: number }, v: number) => plotTop(band) + PLOT_H - ((v - scale.lo) / (scale.hi - scale.lo)) * PLOT_H;

function Stat({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="meal-stats__item">
      <span className="meal-stats__label">{label}</span>
      <strong className="meal-stats__value">{value}</strong>
      <span className="meal-stats__note">{note}</span>
    </div>
  );
}

export function TrendTimeline({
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
  /** 見えている範囲(体重の記録の一覧に使う) */
  onRange(range: { from: string; to: string }): void;
}) {
  const [periodId, setPeriodId] = useState<TrendPeriodId>(DEFAULT_TREND_PERIOD);
  const period = trendPeriod(periodId);
  const [today] = useState(todayJst);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [days, setDays] = useState<ReadonlyMap<string, TrendDay>>(() => new Map());
  const [epoch, setEpoch] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [width, setWidth] = useState(0);
  /** 見えている画面が、何画面目か(描く範囲を決める。1画面動くたびに変わる) */
  const [block, setBlock] = useState(0);
  /** スクロールが止まったときの、見えている区切り(まとめ・縦軸・一覧に使う) */
  const [settled, setSettled] = useState<{ start: number; end: number } | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const loaded = useRef(new Set<number>());
  const generation = useRef(0);
  /** 見ていた右端の日付(期間を変えても、そこを見せ続ける) */
  const anchor = useRef<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const clipId = useId().replace(/:/g, "");

  const buckets = useMemo(() => timelineBuckets(period, today, meta?.earliest ?? null), [period, today, meta?.earliest]);
  const n = buckets.length;
  const bw = width > 0 ? width / period.count : 0;

  // 人が変わったら最初から。記録が変わったら、位置はそのままでデータだけ読み直す
  useEffect(() => {
    setMeta(null);
    anchor.current = null;
    setSelected(null);
  }, [personId]);
  useEffect(() => {
    generation.current += 1;
    loaded.current = new Set();
    setDays(new Map());
    setEpoch((e) => e + 1);
  }, [personId, reloadKey]);

  const load = useCallback(
    async (chunk: number) => {
      if (loaded.current.has(chunk)) return;
      loaded.current.add(chunk);
      const gen = generation.current;
      const { to } = chunkRange(today, chunk);
      try {
        const response = await apiFetch(`/trend?person=${personId}&days=${TREND_MAX_DAYS}&to=${to}`);
        const trend = (await response.json()) as Trend;
        if (gen !== generation.current) return;
        setDays((prev) => {
          const next = new Map(prev);
          for (const d of trend.days) next.set(d.date, d);
          return next;
        });
        if (chunk === 0) setMeta({ earliest: trend.earliest, goalKcal: trend.goalKcal, stepsGoal: trend.stepsGoal });
        setError(null);
      } catch (e) {
        if (gen !== generation.current) return;
        loaded.current.delete(chunk);
        setError(errorText(e));
      }
    },
    [apiFetch, personId, today],
  );

  // 描く範囲: 見えている画面と、その両隣
  const winStart = Math.max(0, Math.min(n - 1, (block - 1) * period.count));
  const winEnd = Math.min(n - 1, (block + 2) * period.count - 1);

  // 描く範囲のデータを読む(いつも今日までの分から)
  useEffect(() => {
    void load(0);
    if (n === 0) return;
    for (const c of chunksFor(today, buckets[winStart]!.from, buckets[winEnd]!.to)) void load(c);
  }, [load, epoch, buckets, winStart, winEnd, n, today]);

  // 幅を測る
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.observe(el);
    setWidth(el.clientWidth);
    return () => observer.disconnect();
  }, []);

  /** 今のスクロール位置で、見えている区切り */
  const visible = useCallback(() => {
    const el = scroller.current;
    if (!el || bw === 0 || n === 0) return null;
    const start = Math.max(0, Math.min(n - period.count, Math.round(el.scrollLeft / bw)));
    return { start: Math.max(0, start), end: Math.min(n - 1, Math.max(0, start) + period.count - 1) };
  }, [bw, n, period.count]);

  const settle = useCallback(() => {
    const v = visible();
    if (!v) return;
    setBlock(Math.floor(v.start / period.count));
    setSettled((s) => (s && s.start === v.start && s.end === v.end ? s : v));
    anchor.current = buckets[v.end]!.to;
  }, [visible, period.count, buckets]);

  // 期間・幅・区切りの数が変わったら、見ていた右端の日付(なければ今日)が右端に来るように置く
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || bw === 0 || n === 0) return;
    const at = anchor.current;
    const index = at ? buckets.findIndex((b) => b.from <= at && at <= b.to) : -1;
    const end = index >= 0 ? Math.max(index, period.count - 1) : n - 1;
    el.scrollLeft = (end + 1) * bw - el.clientWidth;
    settle();
    // 置き直すのは、期間・幅・区切りの数が変わったときだけ(settle は毎回作り直されるので、条件に入れない)
  }, [periodId, bw, n]);

  const onScroll = () => {
    const v = visible();
    if (v) {
      const b = Math.floor(v.start / period.count);
      if (b !== block) setBlock(b);
    }
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(settle, 120);
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);

  useEffect(() => {
    if (settled && buckets[settled.start] && buckets[settled.end]) onRange({ from: buckets[settled.start]!.from, to: buckets[settled.end]!.to });
  }, [settled, buckets, onRange]);

  // 期間を変えたら、押した区切りは外す
  useEffect(() => setSelected(null), [periodId]);

  const points = useMemo(() => {
    const out: TrendPoint[] = [];
    for (let i = winStart; i <= winEnd && i < n; i++) out.push(bucketPoint(days, buckets[i]!, today));
    return out;
  }, [days, buckets, winStart, winEnd, n, today]);

  const view = settled && settled.end < n ? settled : n > 0 ? { start: Math.max(0, n - period.count), end: n - 1 } : null;
  const viewPoints = useMemo(() => (view ? buckets.slice(view.start, view.end + 1).map((b) => bucketPoint(days, b, today)) : []), [view?.start, view?.end, buckets, days, today]);
  const scales = useMemo(() => scalesOf(viewPoints, points, meta), [viewPoints, points, meta]);

  const allDays = useMemo(() => [...days.values()].sort((a, b) => a.date.localeCompare(b.date)), [days]);
  const summary = view && meta ? summarize(allDays, buckets[view.start]!.from, buckets[view.end]!.to, today) : null;
  const noSteps = viewPoints.length > 0 && viewPoints.every((p) => p.steps === null);
  const sel = selected !== null ? buckets[selected] : undefined;
  const selPoint = sel ? bucketPoint(days, sel, today) : undefined;
  const daily = period.unit === "day";

  const go = (dir: -1 | 1) => scroller.current?.scrollBy({ left: dir * (scroller.current?.clientWidth ?? 0), behavior: "smooth" });

  const onPick = (e: MouseEvent<SVGSVGElement>) => {
    if (bw === 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const i = winStart + Math.floor((e.clientX - rect.left) / bw);
    if (i < 0 || i >= n) return;
    setSelected((s) => (s === i ? null : i));
  };

  // 描く(x は描く範囲の左端から)
  const step = tickStep(period);
  const x = (i: number) => (i - winStart) * bw;
  const barW = Math.max(1, bw * (bw >= 6 ? 0.68 : 0.9));
  const barX = (i: number) => x(i) + (bw - barW) / 2;
  const svgW = Math.max(0, (winEnd - winStart + 1) * bw);
  const weightPts = points.flatMap((p, k) => (p.weight === null ? [] : [{ i: winStart + k, w: p.weight }]));
  // 体重の線は、記録のない間が長いところで切る(長い空白を直線でつなぐと、その間も記録があるように見えるため)
  const maxGap = period.unit === "day" ? 14 : period.unit === "week" ? 4 : 2;
  const weightLines: { i: number; w: number }[][] = [];
  for (const pt of weightPts) {
    const last = weightLines.at(-1);
    if (last && pt.i - last.at(-1)!.i <= maxGap) last.push(pt);
    else weightLines.push([pt]);
  }
  const ws = scales.weight;

  const bars = (band: number, key: "kcal" | "steps", scale: { lo: number; hi: number }) =>
    points.map((p, k) => {
      const v = p[key];
      if (v === null || v <= 0) return null;
      const i = winStart + k;
      const y = yOf(band, scale, v);
      return (
        <rect
          key={`${key}${i}`}
          className={`meal-timeline__bar meal-timeline__bar--${key}${p.partial ? " meal-timeline__bar--partial" : ""}`}
          x={barX(i)}
          y={y}
          width={barW}
          height={plotTop(band) + PLOT_H - y}
        />
      );
    });

  const reference = (band: number, scale: { lo: number; hi: number }, value: number | null | undefined) =>
    value !== null && value !== undefined && value <= scale.hi ? (
      <line className="meal-timeline__ref" x1={0} x2={svgW} y1={yOf(band, scale, value)} y2={yOf(band, scale, value)} />
    ) : null;

  const grid = (band: number, scale: { lo: number; hi: number; ticks: number[] }) =>
    scale.ticks.map((t) => <line key={`g${band}-${t}`} className="meal-timeline__grid" x1={0} x2={svgW} y1={yOf(band, scale, t)} y2={yOf(band, scale, t)} />);

  const axis = (band: number, scale: { lo: number; hi: number; ticks: number[] }, format: (v: number) => string) =>
    scale.ticks.map((t) => (
      <text key={`a${band}-${t}`} className="meal-timeline__tick" x={AXIS_W - 4} y={yOf(band, scale, t)} textAnchor="end" dominantBaseline="middle">
        {format(t)}
      </text>
    ));

  const titles = [
    `${daily ? "摂取カロリー(kcal)" : "摂取カロリー(kcal・1日の平均)"}${meta?.goalKcal != null ? ` ┄ 目標 ${kcal(meta.goalKcal)}` : ""}`,
    daily ? "体重(kg。その日いちばん早い時刻の値)" : "体重(kg・平均)",
    `${daily ? "歩数" : "歩数(1日の平均)"} ┄ 目安 ${(meta?.stepsGoal ?? 8000).toLocaleString("ja-JP")}`,
  ];

  return (
    <>
      <div className="meal-segment" role="tablist" aria-label="1画面に出す期間">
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
        <button type="button" className="meal-pager__step" aria-label="前へ" disabled={!view || view.start === 0} onClick={() => go(-1)}>
          ‹
        </button>
        <span className="meal-pager__range">{view ? rangeText(buckets[view.start]!.from, buckets[view.end]!.to, today) : ""}</span>
        <button type="button" className="meal-pager__step" aria-label="次へ" disabled={!view || view.end >= n - 1} onClick={() => go(1)}>
          ›
        </button>
      </div>
      {summary ? (
        <div className="meal-stats" aria-label="見えている範囲のまとめ">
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
              selPoint.kcal !== null ? `${kcal(selPoint.kcal)} kcal${daily ? (selPoint.imported ? "(ヘルスケアから取り込んだ合計)" : `(${selPoint.entries}件)`) : `(${selPoint.entries}日の平均)`}` : "食事の記録なし",
              selPoint.weight !== null ? `${kg(selPoint.weight)} kg` : "体重なし",
              selPoint.steps !== null ? stepsText(selPoint.steps) : "歩数なし",
            ].join(" ・ ")
          : n > period.count
            ? "グラフを押すと、その日の値が出ます。横にスクロールすると、そのまま過去にさかのぼれます"
            : "グラフを押すと、その日の値が出ます"}
      </p>
      {error && <p className="message message--error">{error}</p>}
      <div className="meal-timeline">
        <svg className="meal-timeline__axis" width={AXIS_W} height={HEIGHT} aria-hidden="true">
          {axis(0, scales.kcal, (v) => String(Math.round(v)))}
          {ws && axis(1, ws, (v) => (ws.ticks.some((t) => !Number.isInteger(t)) ? v.toFixed(1) : String(v)))}
          {axis(2, scales.steps, (v) => (v >= 1000 ? `${Math.round(v / 100) / 10}千`.replace(".0千", "千") : String(Math.round(v))))}
        </svg>
        {titles.map((t, band) => (
          <span key={band} className="meal-timeline__title" style={{ top: band * BAND_H }}>
            {t}
          </span>
        ))}
        <div className="meal-timeline__scroll" ref={scroller} onScroll={onScroll}>
          <div className="meal-timeline__track" style={{ width: n * bw, height: HEIGHT }}>
            {bw > 0 && n > 0 && (
              <svg
                className="meal-timeline__svg"
                style={{ left: winStart * bw }}
                width={svgW}
                height={HEIGHT}
                role="img"
                aria-label="摂取カロリー・体重・歩数のグラフ"
                onClick={onPick}
              >
                {/* 日付の縦線と目盛り(今日から数えて、きまった区切りおき) */}
                {points.map((_, k) => {
                  const i = winStart + k;
                  if ((n - 1 - i) % step !== 0) return null;
                  const cx = x(i) + bw / 2;
                  return (
                    <g key={`t${i}`}>
                      <line className="meal-timeline__vgrid" x1={cx} x2={cx} y1={TITLE_H} y2={HEIGHT - X_H} />
                      <text className="meal-timeline__tick" x={cx} y={HEIGHT - 4} textAnchor={i === n - 1 ? "end" : i === 0 ? "start" : "middle"}>
                        {buckets[i]!.label}
                      </text>
                    </g>
                  );
                })}
                {selected !== null && selected >= winStart && selected <= winEnd && (
                  <rect className="meal-timeline__sel" x={x(selected)} y={0} width={bw} height={HEIGHT - X_H} />
                )}
                <defs>
                  {[0, 1, 2].map((band) => (
                    <clipPath key={band} id={`${clipId}-${band}`}>
                      <rect x={0} y={plotTop(band) - 4} width={svgW} height={PLOT_H + 8} />
                    </clipPath>
                  ))}
                </defs>
                {grid(0, scales.kcal)}
                <g clipPath={`url(#${clipId}-0)`}>{bars(0, "kcal", scales.kcal)}</g>
                {reference(0, scales.kcal, meta?.goalKcal)}
                {ws && grid(1, ws)}
                {ws && (
                  <g clipPath={`url(#${clipId}-1)`}>
                    {weightLines.map(
                      (line) =>
                        line.length > 1 && (
                          <polyline
                            key={`l${line[0]!.i}`}
                            className="meal-timeline__line"
                            points={line.map((p) => `${x(p.i) + bw / 2},${yOf(1, ws, p.w)}`).join(" ")}
                          />
                        ),
                    )}
                    {weightPts.map((p) => (
                      <circle key={`w${p.i}`} className="meal-timeline__dot" cx={x(p.i) + bw / 2} cy={yOf(1, ws, p.w)} r={bw >= 12 ? 3.5 : bw >= 5 ? 2.5 : 1.5} />
                    ))}
                  </g>
                )}
                {grid(2, scales.steps)}
                <g clipPath={`url(#${clipId}-2)`}>{bars(2, "steps", scales.steps)}</g>
                {reference(2, scales.steps, meta?.stepsGoal)}
              </svg>
            )}
          </div>
        </div>
      </div>
      {meta && noSteps ? (
        <p className="note">
          この範囲の歩数はありません。{isSelf ? <Link href={featureSettingsPath(featureId)}>ショートカットの設定</Link> : "歩数は本人のショートカットから届きます。"}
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
