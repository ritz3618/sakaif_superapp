/**
 * 推定1RM の推移(段階4。メモの決定「推定1RM の推移のグラフ」。見せ方は Claude の判断 2026-12-17)。
 * - 1本の線(日ごとのいちばん大きい推定1RM)。最高の日と最後の日だけに数字を添える
 * - 期間は「3か月・1年・すべて」(上に1列で並べる)
 * - 押した(なぞった)ところに近い日の、日付と値を出す
 * - 今のアプリの「グラフが見にくい」(メモ)を受けて、軸と目盛りは控えめにし、線と数字を主役にする
 */
import { useMemo, useState, type PointerEvent } from "react";
import { dateLabel, kg } from "./format";

type Point = { date: string; oneRm: number };
type Range = "3m" | "1y" | "all";

const RANGES: { id: Range; label: string; days: number | null }[] = [
  { id: "3m", label: "3か月", days: 92 },
  { id: "1y", label: "1年", days: 366 },
  { id: "all", label: "すべて", days: null },
];

const W = 340;
const H = 170;
const PAD = { top: 22, right: 14, bottom: 22, left: 36 };
const dayNum = (d: string) => Date.parse(`${d}T00:00:00Z`) / 86_400_000;
const round1 = (v: number) => Math.round(v * 10) / 10;

/** 目盛りの間隔(1・2・5 × 10^n で、3〜4本になるもの) */
function niceStep(span: number): number {
  const raw = span / 3;
  const p = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 5, 10].map((m) => m * p).find((s) => s >= raw) ?? raw;
}

export function TrendChart({ points, date }: { points: readonly Point[]; date: string }) {
  const [range, setRange] = useState<Range>("3m");
  const [active, setActive] = useState<number | null>(null);
  const days = RANGES.find((r) => r.id === range)!.days;
  const shown = useMemo(() => (days === null ? points : points.filter((p) => dayNum(p.date) > dayNum(date) - days)), [points, days, date]);

  if (points.length < 2) return null;
  const header = (
    <div className="training-trend__head">
      <h3>推定1RM の推移</h3>
      <div className="training-trend__ranges" role="group" aria-label="期間">
        {RANGES.map((r) => (
          <button
            key={r.id}
            type="button"
            className={r.id === range ? "training-trend__range training-trend__range--on" : "training-trend__range"}
            aria-pressed={r.id === range}
            onClick={() => {
              setRange(r.id);
              setActive(null);
            }}
          >
            {r.label}
          </button>
        ))}
      </div>
    </div>
  );
  if (shown.length < 2)
    return (
      <section className="training-trend">
        {header}
        <p className="note">この期間の記録は {shown.length} 日だけです。期間を広げてください。</p>
      </section>
    );

  const x0 = days === null ? dayNum(shown[0]!.date) : dayNum(date) - days;
  const x1 = dayNum(date);
  const values = shown.map((p) => p.oneRm);
  const hi = Math.max(...values);
  const lo = Math.min(...values);
  // 縦軸は、いちばん大きい値の1割より狭くしない(0.7kg の差が急な下がりに見えないように)
  const span = Math.max(hi - lo, hi * 0.1, 1);
  const mid = (hi + lo) / 2;
  const step = niceStep(span);
  const y0 = Math.max(0, Math.floor((mid - span / 2) / step) * step);
  const y1 = Math.max(y0 + step, Math.ceil((mid + span / 2) / step) * step);
  const px = (d: string) => PAD.left + ((dayNum(d) - x0) / Math.max(1, x1 - x0)) * (W - PAD.left - PAD.right);
  const py = (v: number) => PAD.top + (1 - (v - y0) / (y1 - y0)) * (H - PAD.top - PAD.bottom);
  const ticks: number[] = [];
  for (let v = y0; v <= y1 + 1e-9; v += step) ticks.push(v);
  const path = shown.map((p, i) => `${i === 0 ? "M" : "L"}${px(p.date).toFixed(1)},${py(p.oneRm).toFixed(1)}`).join("");
  const best = shown.reduce((a, b, i) => (b.oneRm > shown[a]!.oneRm ? i : a), 0);
  const last = shown.length - 1;
  const markers = shown.length <= 40;

  const pick = (e: PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * W;
    let near = 0;
    shown.forEach((p, i) => {
      if (Math.abs(px(p.date) - x) < Math.abs(px(shown[near]!.date) - x)) near = i;
    });
    setActive(near);
  };
  const label = (i: number, text: string) => {
    const p = shown[i]!;
    const x = px(p.date);
    return (
      <text x={x} y={py(p.oneRm) - 9} textAnchor={x > W - 50 ? "end" : x < PAD.left + 30 ? "start" : "middle"} className="training-trend__label">
        {text}
      </text>
    );
  };
  const a = active !== null ? shown[active] : null;
  const first = shown[0]!;
  const change = shown[last]!.oneRm - first.oneRm;

  return (
    <section className="training-trend">
      {header}
      <p className="training-trend__summary">
        {a ? (
          <>
            {dateLabel(a.date, true)} <strong>{kg(round1(a.oneRm))}kg</strong>
          </>
        ) : (
          <>
            この期間 {change >= 0 ? "+" : "−"}
            <strong>{kg(round1(Math.abs(change)))}kg</strong>({kg(round1(first.oneRm))} → {kg(round1(shown[last]!.oneRm))})
          </>
        )}
      </p>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="training-trend__svg"
        role="img"
        aria-label={`推定1RM の推移。${shown.length}日分。最高は ${dateLabel(shown[best]!.date, true)} の ${kg(round1(shown[best]!.oneRm))}kg`}
        onPointerDown={pick}
        onPointerMove={(e) => e.buttons > 0 && pick(e)}
        // 指で押したときは、離したあとも値を出したままにする(指を離すと pointerleave が来るため、マウスのときだけ消す)
        onPointerLeave={(e) => e.pointerType === "mouse" && setActive(null)}
      >
        {ticks.map((v) => (
          <g key={v}>
            <line x1={PAD.left} x2={W - PAD.right} y1={py(v)} y2={py(v)} className="training-trend__grid" />
            <text x={PAD.left - 6} y={py(v) + 4} textAnchor="end" className="training-trend__axis">
              {kg(round1(v))}
            </text>
          </g>
        ))}
        <text x={PAD.left} y={H - 4} className="training-trend__axis">
          {dateLabel(new Date(x0 * 86_400_000).toISOString().slice(0, 10), true)}
        </text>
        <text x={W - PAD.right} y={H - 4} textAnchor="end" className="training-trend__axis">
          {dateLabel(date, true)}
        </text>
        <path d={path} className="training-trend__line" />
        {markers && shown.map((p) => <circle key={p.date} cx={px(p.date)} cy={py(p.oneRm)} r={3} className="training-trend__dot" />)}
        <circle cx={px(shown[best]!.date)} cy={py(shown[best]!.oneRm)} r={5} className="training-trend__best" />
        {label(best, `最高 ${kg(round1(shown[best]!.oneRm))}`)}
        {best !== last && label(last, kg(round1(shown[last]!.oneRm)))}
        {a && (
          <g>
            <line x1={px(a.date)} x2={px(a.date)} y1={PAD.top} y2={H - PAD.bottom} className="training-trend__cross" />
            <circle cx={px(a.date)} cy={py(a.oneRm)} r={5} className="training-trend__active" />
          </g>
        )}
      </svg>
      <details className="training-trend__table">
        <summary>数字で見る</summary>
        <table>
          <tbody>
            {[...shown].reverse().map((p) => (
              <tr key={p.date}>
                <th scope="row">{dateLabel(p.date, true)}</th>
                <td>{kg(round1(p.oneRm))}kg</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}
