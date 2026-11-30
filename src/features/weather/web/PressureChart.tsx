/**
 * 気圧のグラフ(頭痛ーるの気圧グラフのレイアウトに準拠。絵・キャラクターは使わない)。
 * - 上から、日付の帯・時刻の目盛り・気温・天気のアイコン・気圧の折れ線。
 * - 折れ線は1本だけ(グラフは1つに1つの値)。背景を判定の段階で塗り分け、斜線の帯の中に矢印と段階の名前を出す。
 * - 過ぎた時間は灰色にし、今の時刻に赤い縦線を引く。押すと、その時刻の値が上に出る。
 * - 横にスクロールする。縦軸の目盛り(5hPa ごと)は左に重ねて固定する。
 */
import { useEffect, useId, useMemo, useRef, useState, type MouseEvent } from "react";
import { HOUR_MS, LEVEL_LABEL, pressureAt } from "../shared/judge";
import type { Band, HourPoint } from "../shared/types";
import { jstDayOf, jstHourOf } from "../shared/weather-kind";
import { LevelGlyph, WeatherGlyph } from "./icons";
import { weekday } from "./format";

const DAY_H = 22;
const TICK_H = 22;
const TEMP_H = 20;
const ICON_H = 32;
const HEAD = DAY_H + TICK_H + TEMP_H + ICON_H;
const LOW_H = 12;
const PAD_X = 16;
const LEVELS = ["slight", "moderate", "severe", "rise"] as const;

export interface PressureChartProps {
  points: readonly HourPoint[];
  bands: readonly Band[];
  /** 表示する範囲(時間の始まり、UTC ミリ秒)。to を含む */
  from: number;
  to: number;
  /** 1時間の幅(px) */
  hourWidth: number;
  /** 気温とアイコンを出す間隔(時間) */
  every: number;
  now: number;
  selected: number;
  onSelect(at: number): void;
  lowPressure: number;
  /** この時刻が見える位置までスクロールする(値が変わるたびに) */
  scrollTarget: number;
  /** 同じ時刻でも、値が変わればもう一度スクロールを合わせる */
  scrollKey?: number;
  plotHeight?: number;
}

function yRange(values: number[]): { lo: number; hi: number } {
  if (values.length === 0) return { lo: 1000, hi: 1025 };
  let lo = Math.floor((Math.min(...values) - 1.5) / 5) * 5;
  let hi = Math.ceil((Math.max(...values) + 1.5) / 5) * 5;
  // 変化が小さい日も、15hPa の幅は取る(小さな揺れを大きく見せないため)
  while (hi - lo < 15) {
    hi += 5;
    if (hi - lo < 15) lo -= 5;
  }
  return { lo, hi };
}

export function PressureChart({
  points,
  bands,
  from,
  to,
  hourWidth,
  every,
  now,
  selected,
  onSelect,
  lowPressure,
  scrollTarget,
  scrollKey = 0,
  plotHeight = 170,
}: PressureChartProps) {
  const id = useId().replace(/:/g, "");
  const scroller = useRef<HTMLDivElement>(null);
  // 日付の名前は、見えている範囲の左端に寄せる(スクロールしても、どの日か分かるように)
  const [view, setView] = useState({ left: 0, width: 360 });
  const frame = useRef(0);
  const onScroll = () => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const el = scroller.current;
      if (el) setView({ left: el.scrollLeft, width: el.clientWidth });
    });
  };
  const visible = useMemo(() => points.filter((p) => p.at >= from && p.at <= to), [points, from, to]);
  const { lo, hi } = useMemo(() => yRange(visible.map((p) => p.pressure).filter((v): v is number => v !== null)), [visible]);
  const hours = Math.round((to - from) / HOUR_MS);
  const width = PAD_X * 2 + hours * hourWidth;
  const height = HEAD + plotHeight + LOW_H;
  const x = (at: number) => PAD_X + ((at - from) / HOUR_MS) * hourWidth;
  const y = (v: number) => HEAD + ((hi - v) / (hi - lo)) * plotHeight;

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    el.scrollLeft = Math.max(0, x(scrollTarget) - el.clientWidth * 0.3);
    setView({ left: el.scrollLeft, width: el.clientWidth });
    // スクロールは、目標の時刻か範囲が変わったときだけ合わせる
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollTarget, scrollKey, from, hourWidth]);

  const path = useMemo(() => {
    let d = "";
    let prev: number | null = null;
    for (const p of visible) {
      if (p.pressure === null) {
        prev = null;
        continue;
      }
      d += `${prev !== null && p.at - prev === HOUR_MS ? "L" : "M"} ${x(p.at).toFixed(1)} ${y(p.pressure).toFixed(1)} `;
      prev = p.at;
    }
    return d;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, lo, hi, from, hourWidth]);

  const ticks: number[] = [];
  for (let at = from; at <= to; at += HOUR_MS) ticks.push(at);
  const days = ticks.filter((at, i) => i === 0 || jstHourOf(at) === 0);
  const grid: number[] = [];
  for (let v = lo; v <= hi; v += 5) grid.push(v);
  const stripes: number[] = [];
  for (let v = lo; v < hi; v += 1) stripes.push(v);
  const nowP = pressureAt(points, now);
  const selP = pressureAt(points, selected);
  const lowRuns = visible.filter((p) => p.pressure !== null && p.pressure < lowPressure);

  const pick = (e: MouseEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * width;
    const at = from + Math.round((px - PAD_X) / hourWidth) * HOUR_MS;
    onSelect(Math.min(to, Math.max(from, at)));
  };

  return (
    <div className="weather-chart" style={{ height }}>
      <div className="weather-chart__scroll" ref={scroller} onScroll={onScroll}>
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} onClick={pick} role="img" aria-label="気圧のグラフ">
          <defs>
            {LEVELS.map((level) => (
              <pattern key={level} id={`${id}-${level}`} width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">
                <rect width="9" height="9" className={`weather-hatch weather-hatch--${level}`} />
                <line x1="0" y1="0" x2="0" y2="9" className={`weather-hatch-line weather-hatch-line--${level}`} />
              </pattern>
            ))}
          </defs>
          {/* 日付の帯と、時刻の目盛り */}
          {days.map((at, i) => {
            const end = days[i + 1] ?? to;
            const day = jstDayOf(at);
            // 見えている左端(縦軸の目盛りの右)に寄せ、日の終わりの手前で止める
            const labelX = Math.min(Math.max(x(at) + 6, view.left + 44), x(end) - 52);
            return (
              <g key={at}>
                <rect x={x(at)} y={0} width={x(end) - x(at)} height={DAY_H} className={i % 2 ? "weather-chart__day weather-chart__day--alt" : "weather-chart__day"} />
                <text x={Math.max(x(at) + 6, labelX)} y={DAY_H - 6} className="weather-chart__day-label">
                  {Number(day.slice(8, 10))}({weekday(day)})
                </text>
              </g>
            );
          })}
          {/* 気圧の面: 1hPa ごとの縞と、5hPa ごとの破線 */}
          {stripes.map((v) =>
            v % 2 === 0 ? <rect key={v} x={0} width={width} y={y(v + 1)} height={y(v) - y(v + 1)} className="weather-chart__stripe" /> : null,
          )}
          {grid.map((v) => (
            <line key={v} x1={0} x2={width} y1={y(v)} y2={y(v)} className="weather-chart__grid" />
          ))}
          {/* 判定の帯 */}
          {bands.map((b) => {
            const bx = x(Math.max(b.from, from));
            const bw = x(Math.min(b.to, to)) - bx;
            if (bw <= 0) return null;
            const cx = bx + bw / 2;
            return (
              <g key={`${b.from}-${b.level}`}>
                <rect x={bx} y={HEAD} width={bw} height={plotHeight} fill={`url(#${id}-${b.level})`} className="weather-band" />
                {bw >= 24 && <LevelGlyph level={b.level} x={cx} y={HEAD + 34} size={Math.min(30, bw * 0.7)} />}
                {bw >= 40 && (
                  <text
                    x={cx}
                    y={HEAD + 66}
                    textAnchor="middle"
                    className={`weather-band__label weather-band__label--${b.level}${bw < 60 ? " weather-band__label--small" : ""}`}
                  >
                    {LEVEL_LABEL[b.level]}
                  </text>
                )}
              </g>
            );
          })}
          {/* 過ぎた時間 */}
          {now > from && <rect x={0} y={DAY_H} width={Math.min(width, x(now))} height={height - DAY_H} className="weather-chart__past" />}
          {/* 時刻の目盛り */}
          {ticks.map((at) => {
            const h = jstHourOf(at);
            const major = h % 3 === 0;
            const showLabel = every >= 6 ? h % 6 === 0 : major;
            return (
              <g key={at}>
                <line x1={x(at)} x2={x(at)} y1={DAY_H + TICK_H - (major ? 9 : 5)} y2={DAY_H + TICK_H} className="weather-chart__tick" />
                {showLabel && (
                  <text x={x(at)} y={DAY_H + 14} textAnchor="middle" className={h % 12 === 0 ? "weather-chart__hour weather-chart__hour--strong" : "weather-chart__hour"}>
                    {h % 12 === 0 ? `${h}時` : h}
                  </text>
                )}
                {major && every < 6 && <line x1={x(at)} x2={x(at)} y1={HEAD} y2={HEAD + plotHeight} className="weather-chart__vline" />}
              </g>
            );
          })}
          {/* 気温と天気(every 時間ごと) */}
          {visible
            .filter((p) => jstHourOf(p.at) % every === 0)
            .map((p) => (
              <g key={p.at}>
                {p.temperature !== null && (
                  <text x={x(p.at)} y={DAY_H + TICK_H + 15} textAnchor="middle" className={p.at >= now - HOUR_MS ? "weather-chart__temp" : "weather-chart__temp weather-chart__temp--past"}>
                    {Math.round(p.temperature)}℃
                  </text>
                )}
                {p.weather && <WeatherGlyph kind={p.weather} night={p.isDay === false} x={x(p.at)} y={DAY_H + TICK_H + TEMP_H + ICON_H / 2} size={ICON_H - 4} />}
              </g>
            ))}
          {/* 気圧の折れ線 */}
          <path d={path} className="weather-chart__line" />
          {/* 低い気圧の印(線の下の帯) */}
          {lowRuns.map((p) => (
            <rect key={p.at} x={x(p.at) - hourWidth / 2} y={HEAD + plotHeight + 3} width={hourWidth} height={LOW_H - 5} className="weather-chart__low" />
          ))}
          {/* 選んだ時刻 */}
          {selected !== Math.floor(now / HOUR_MS) * HOUR_MS && selP !== null && (
            <g>
              <line x1={x(selected)} x2={x(selected)} y1={DAY_H} y2={HEAD + plotHeight} className="weather-chart__selected" />
              <circle cx={x(selected)} cy={y(selP)} r={5} className="weather-chart__selected-dot" />
            </g>
          )}
          {/* 今 */}
          {now >= from && now <= to && (
            <g>
              <line x1={x(now)} x2={x(now)} y1={DAY_H} y2={HEAD + plotHeight + LOW_H} className="weather-chart__now" />
              <path d={`M ${x(now) - 5} ${DAY_H + TICK_H - 2} L ${x(now) + 5} ${DAY_H + TICK_H - 2} L ${x(now)} ${DAY_H + TICK_H + 5} Z`} className="weather-chart__now-mark" />
              {nowP !== null && <circle cx={x(now)} cy={y(nowP)} r={6} className="weather-chart__now-dot" />}
            </g>
          )}
        </svg>
      </div>
      {/* 縦軸の目盛り(スクロールしても動かない) */}
      <div className="weather-chart__axis" aria-hidden="true">
        {grid.map((v) => (
          <span key={v} className="weather-chart__axis-label" style={{ top: y(v) }}>
            {v}
          </span>
        ))}
        {lowRuns.length > 0 && (
          <span className="weather-chart__axis-low" style={{ top: HEAD + plotHeight + 2 }}>
            低
          </span>
        )}
      </div>
    </div>
  );
}
