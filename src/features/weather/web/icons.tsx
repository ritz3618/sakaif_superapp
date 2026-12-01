/**
 * 天気と判定のアイコン(自前の SVG。ほかのアプリのアイコン・キャラクターは使わない: 公開リポジトリのため)。
 * 色は weather.css の変数で決める(ライトとダークで変える)。
 */
import type { Level, WeatherKind } from "../shared/types";
import type { DayWeather } from "../shared/weather-kind";
import { WEATHER_LABEL, dayWeatherLabel } from "../shared/weather-kind";

function Sun({ x = 0, y = 0, r = 7 }: { x?: number; y?: number; r?: number }) {
  const rays = Array.from({ length: 8 }, (_, i) => {
    const a = (i * Math.PI) / 4;
    return (
      <line
        key={i}
        x1={x + Math.cos(a) * (r + 2.5)}
        y1={y + Math.sin(a) * (r + 2.5)}
        x2={x + Math.cos(a) * (r + 5.5)}
        y2={y + Math.sin(a) * (r + 5.5)}
        className="weather-icon__ray"
      />
    );
  });
  return (
    <g>
      {rays}
      <circle cx={x} cy={y} r={r} className="weather-icon__sun" />
    </g>
  );
}

function Moon({ x = 0, y = 0, r = 8 }: { x?: number; y?: number; r?: number }) {
  // 三日月(大きい円から、ずらした円を切り抜く)
  const d = `M ${x + r * 0.3} ${y - r} A ${r} ${r} 0 1 0 ${x + r} ${y + r * 0.35} A ${r * 0.78} ${r * 0.78} 0 1 1 ${x + r * 0.3} ${y - r} Z`;
  return <path d={d} className="weather-icon__moon" />;
}

function Cloud({ x = 0, y = 0, s = 1, dark = false }: { x?: number; y?: number; s?: number; dark?: boolean }) {
  const d =
    "M -9 5 H 9 A 5 5 0 0 0 8.5 -4.8 A 7 7 0 0 0 -4.5 -6.2 A 5.2 5.2 0 0 0 -9 5 Z";
  return <path d={d} transform={`translate(${x} ${y}) scale(${s})`} className={dark ? "weather-icon__cloud weather-icon__cloud--dark" : "weather-icon__cloud"} />;
}

function Drops({ y = 8 }: { y?: number }) {
  return (
    <g className="weather-icon__drop">
      {[-6, 0, 6].map((x) => (
        <line key={x} x1={x + 1.5} y1={y} x2={x - 0.5} y2={y + 5} />
      ))}
    </g>
  );
}

function Flakes({ y = 10 }: { y?: number }) {
  return (
    <g className="weather-icon__flake">
      {[-6, 0, 6].map((x) => (
        <circle key={x} cx={x} cy={y + (x === 0 ? 2 : 0)} r={1.6} />
      ))}
    </g>
  );
}

/** 天気のアイコンの中身(-14〜14 の範囲に描く) */
function Glyph({ kind, night }: { kind: WeatherKind; night: boolean }) {
  const Sky = night ? Moon : Sun;
  switch (kind) {
    case "clear":
      return <Sky />;
    case "partly":
      return (
        <>
          <g transform="translate(-4 -4) scale(0.8)">
            <Sky />
          </g>
          <Cloud x={3} y={4} s={0.85} />
        </>
      );
    case "cloudy":
      return <Cloud s={1.2} />;
    case "fog":
      return (
        <>
          <Cloud y={-3} s={1} />
          <g className="weather-icon__fog">
            <line x1={-10} y1={7} x2={10} y2={7} />
            <line x1={-7} y1={11} x2={8} y2={11} />
          </g>
        </>
      );
    case "rain":
      return (
        <>
          <Cloud y={-3} s={1.1} dark />
          <Drops y={6} />
        </>
      );
    case "snow":
      return (
        <>
          <Cloud y={-3} s={1.1} />
          <Flakes y={7} />
        </>
      );
    case "thunder":
      return (
        <>
          <Cloud y={-4} s={1.1} dark />
          <path d="M 1 3 L -3 9 L 0 9 L -2 14 L 4 7 L 1 7 L 3 3 Z" className="weather-icon__bolt" />
        </>
      );
  }
}

export function WeatherIcon({ kind, night = false, size = 28 }: { kind: WeatherKind | null; night?: boolean; size?: number }) {
  if (!kind) return <span className="weather-icon weather-icon--none" style={{ width: size, height: size }} />;
  return (
    <svg className="weather-icon" width={size} height={size} viewBox="-15 -15 30 30" role="img" aria-label={WEATHER_LABEL[kind]}>
      <Glyph kind={kind} night={night} />
    </svg>
  );
}

/** グラフの中に置く天気のアイコン(svg の中で使う) */
export function WeatherGlyph({ kind, night, x, y, size }: { kind: WeatherKind; night: boolean; x: number; y: number; size: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${size / 30})`} className="weather-icon">
      <Glyph kind={kind} night={night} />
    </g>
  );
}

/** 1日の天気(主のアイコンに、「時々」の天気を小さく添える) */
export function DayWeatherIcon({ day, size = 56 }: { day: DayWeather | null; size?: number }) {
  if (!day) return <span className="weather-icon weather-icon--none" style={{ width: size, height: size }} />;
  return (
    <span className="weather-day-icon" style={{ width: size * (day.sub ? 1.45 : 1), height: size }} role="img" aria-label={dayWeatherLabel(day)}>
      <WeatherIcon kind={day.main} size={size} />
      {day.sub && (
        <span className="weather-day-icon__sub">
          <WeatherIcon kind={day.sub} size={size * 0.62} />
        </span>
      )}
    </span>
  );
}

/** 判定の段階の矢印(下降は下向き、上昇は上向き)。svg の中で使う */
export function LevelGlyph({ level, x, y, size }: { level: Exclude<Level, "none">; x: number; y: number; size: number }) {
  const s = size / 24;
  const down = "M -8 -9 C -2 -9 3 -6 3 1 L 3 3 L 7 3 L 0 11 L -7 3 L -3 3 L -3 1 C -3 -4 -5 -5 -8 -5 Z";
  const up = "M -8 9 C -2 9 3 6 3 -1 L 3 -3 L 7 -3 L 0 -11 L -7 -3 L -3 -3 L -3 -1 C -3 4 -5 5 -8 5 Z";
  if (level === "severe") {
    // 警戒は、下向きの矢印の右に爆弾を添える(12-01 ユーザーの依頼。自前の絵)
    return (
      <g transform={`translate(${x} ${y}) scale(${s})`}>
        <path d={down} transform="translate(-6 0)" className="weather-level-glyph weather-level-glyph--severe" />
        <Bomb x={9} y={1} />
      </g>
    );
  }
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <path d={level === "rise" ? up : down} className={`weather-level-glyph weather-level-glyph--${level}`} />
    </g>
  );
}

/** 爆弾(丸い本体・口金・導火線・火花) */
function Bomb({ x, y }: { x: number; y: number }) {
  const sparks = Array.from({ length: 6 }, (_, i) => {
    const a = (i * Math.PI) / 3;
    return <line key={i} x1={6 + Math.cos(a) * 1.2} y1={-9 + Math.sin(a) * 1.2} x2={6 + Math.cos(a) * 3.2} y2={-9 + Math.sin(a) * 3.2} />;
  });
  return (
    <g transform={`translate(${x} ${y})`} className="weather-bomb">
      <path d="M 2 -4 Q 4 -9 6 -9" className="weather-bomb__fuse" />
      <rect x={-0.5} y={-6} width={4} height={3} rx={0.8} transform="rotate(30 1.5 -4.5)" className="weather-bomb__cap" />
      <circle cx={0} cy={2} r={6.5} className="weather-bomb__body" />
      <circle cx={-2.3} cy={-0.3} r={1.6} className="weather-bomb__shine" />
      <g className="weather-bomb__spark">{sparks}</g>
    </g>
  );
}
