/**
 * 天気の種類の名前と、1日の天気のまとめ(サーバーと画面の両方で使う)。
 */
import { HOUR_MS, round1 } from "./judge";
import type { HourPoint, WeatherKind } from "./types";

export const WEATHER_LABEL: Record<WeatherKind, string> = {
  clear: "晴れ",
  partly: "晴れ時々くもり",
  cloudy: "くもり",
  fog: "霧",
  rain: "雨",
  snow: "雪",
  thunder: "雷雨",
};

/** 1日のまとめの天気(main が主、sub は「時々」で添える) */
export interface DayWeather {
  main: WeatherKind;
  sub: WeatherKind | null;
}

const SHORT: Record<WeatherKind, string> = {
  clear: "晴れ",
  partly: "晴れ",
  cloudy: "くもり",
  fog: "霧",
  rain: "雨",
  snow: "雪",
  thunder: "雷雨",
};

export function dayWeatherLabel(day: DayWeather): string {
  if (!day.sub) return WEATHER_LABEL[day.main];
  return `${SHORT[day.main]}時々${SHORT[day.sub]}`;
}

/** 晴れとくもりは、「晴れ時々くもり」を晴れとくもりの半分ずつとして数える */
function weight(kind: WeatherKind): [WeatherKind, number][] {
  return kind === "partly" ? [["clear", 0.5], ["cloudy", 0.5]] : [[kind, 1]];
}

const WET: readonly WeatherKind[] = ["rain", "snow", "thunder"];

/**
 * 日中(6〜18時)の天気から、1日の天気を決める。
 * - 雨・雪・雷が2時間以上あれば、それを主か「時々」に入れる(日中の半分以上なら主)。
 * - それ以外は、晴れ・くもり・霧のうち多いものを主にし、2番目が4分の1以上なら「時々」に添える。
 */
export function summarizeDay(kinds: readonly (WeatherKind | null)[]): DayWeather | null {
  const known = kinds.filter((k): k is WeatherKind => k !== null);
  if (known.length === 0) return null;
  const counts = new Map<WeatherKind, number>();
  for (const k of known) for (const [kind, w] of weight(k)) counts.set(kind, (counts.get(kind) ?? 0) + w);
  const wet = WET.map((k) => [k, counts.get(k) ?? 0] as const).sort((a, b) => b[1] - a[1])[0]!;
  const dry = (["clear", "cloudy", "fog"] as const)
    .map((k) => [k, counts.get(k) ?? 0] as const)
    .sort((a, b) => b[1] - a[1]);
  const total = known.length;
  if (wet[1] >= 2) {
    if (wet[1] >= total / 2) return { main: wet[0], sub: dry[0]![1] >= total / 4 ? dry[0]![0] : null };
    return { main: dry[0]![0], sub: wet[0] };
  }
  const [first, second] = dry;
  return { main: first![0], sub: second![1] >= total / 4 && second![1] > 0 ? second![0] : null };
}

export interface DaySummary {
  /** 日本時間の日付(YYYY-MM-DD) */
  day: string;
  weather: DayWeather | null;
  max: number | null;
  min: number | null;
  /** 1日の降水量の合計(mm) */
  precipitation: number | null;
  /** 粗い予報だけの日 */
  rough: boolean;
}

const JST = 9 * HOUR_MS;

export function jstDayOf(at: number): string {
  return new Date(at + JST).toISOString().slice(0, 10);
}

export function jstHourOf(at: number): number {
  return new Date(at + JST).getUTCHours();
}

/** 1時間ごとの値を、日本時間の日ごとにまとめる(24時間そろっていない日の最高・最低も、ある分で出す) */
export function summarizeDays(points: readonly HourPoint[]): DaySummary[] {
  const byDay = new Map<string, HourPoint[]>();
  for (const p of points) {
    const day = jstDayOf(p.at);
    const list = byDay.get(day) ?? [];
    list.push(p);
    byDay.set(day, list);
  }
  return [...byDay.entries()].map(([day, list]) => {
    const temps = list.map((p) => p.temperature).filter((v): v is number => v !== null);
    const rain = list.map((p) => p.precipitation).filter((v): v is number => v !== null);
    const daytime = list.filter((p) => {
      const h = jstHourOf(p.at);
      return h >= 6 && h < 18;
    });
    return {
      day,
      weather: summarizeDay((daytime.length > 0 ? daytime : list).map((p) => p.weather)),
      max: temps.length ? round1(Math.max(...temps)) : null,
      min: temps.length ? round1(Math.min(...temps)) : null,
      precipitation: rain.length ? round1(rain.reduce((a, b) => a + b, 0)) : null,
      rough: list.every((p) => p.resolution === "coarse"),
    };
  });
}
