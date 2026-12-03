/**
 * iPhone のウィジェットに載せる値(引き継ぎメモ 12 節。純粋な計算。テストで確かめている)。
 * - 項目「気圧」: ホームのカードと同じく、注意以上の下降の帯を見る。今その中なら「いま警戒」、48時間以内に始まるなら「明日3時〜 注意」。
 *   小サイズで大きく出すのは、帯の始まりの3時間前から(2026-12-01 ユーザー了承)。
 * - グラフ「気圧」: 細かい予報(1時間ごと)の、6時間前から72時間先まで。帯は、やや注意と上昇注意も含めて画面と同じものを出す。
 * - 一言: 気圧の画面の吹き出しの、さぶろーのひとこと(comments.ts。ユーザー確認済み)をそのまま使う(2026-12-01 ユーザー決定)。
 */
import type { FeatureWidgetData, WidgetBand, WidgetForecast, WidgetItemValue } from "../../../core/shared/widget";
import { jstDayOf, jstHourOf, popBetween, roundPop, summarizeDay, summarizeDays } from "./weather-kind";

/** 3時間ごとの欄の数 */
const SLOT_COUNT = 8;
import { commentLine } from "./comments";
import { formatChange, HOUR_MS, judgeHours, LEVEL_LABEL, LEVEL_RANK, pressureAt, toBands } from "./judge";
import { dayWord, fineBands, hourLabel, jstDayStart, todaySituation } from "./summary";
import type { Band, HourPoint, Thresholds, WeatherKind } from "./types";

const DAY_MS = 24 * HOUR_MS;
/** 小サイズで大きく出し始める、帯の始まりの何時間前か */
export const FOCUS_BEFORE_MS = 3 * HOUR_MS;
/** 次の帯を探す範囲 */
const HORIZON_MS = 48 * HOUR_MS;
/** グラフの範囲 */
const CHART_BEFORE_MS = 6 * HOUR_MS;
const CHART_AFTER_MS = 72 * HOUR_MS;

const iso = (t: number) => new Date(t).toISOString();

function strengthOf(band: Band): WidgetBand["strength"] {
  return band.level === "severe" ? 3 : band.level === "moderate" ? 2 : 1;
}

/** 項目「気圧」 */
export function pressureItem(points: readonly HourPoint[], thresholds: Thresholds, now: number): WidgetItemValue {
  if (points.length === 0) return { key: "pressure", label: "気圧", icon: "🌀", text: "予報を取得中", level: "normal" };
  const bands = fineBands(points, thresholds).filter((b) => b.level !== "rise" && LEVEL_RANK[b.level] >= LEVEL_RANK.moderate);
  const current = bands.find((b) => b.from <= now && now < b.to);
  if (current) {
    const label = LEVEL_LABEL[current.level];
    return {
      key: "pressure",
      label: "気圧",
      icon: "🌀",
      text: `いま${label}`,
      sub: `〜${hourLabel(current.to, true)}時`,
      level: "warn",
      focusFrom: iso(current.from - FOCUS_BEFORE_MS),
      focus: { title: `気圧・${label}`, big: `〜${hourLabel(current.to, true)}時`, sub: `いま・3時間で${formatChange(current.change)}hPa` },
    };
  }
  const next = bands.find((b) => b.from >= now && b.from < now + HORIZON_MS);
  if (next) {
    const label = LEVEL_LABEL[next.level];
    const when = `${dayWord(next.from, now)}${hourLabel(next.from)}時〜`;
    return {
      key: "pressure",
      label: "気圧",
      icon: "🌀",
      text: when,
      sub: label,
      level: "notice",
      warnFrom: iso(next.from),
      focusFrom: iso(next.from - FOCUS_BEFORE_MS),
      focus: { title: `気圧・${label}`, big: `${hourLabel(next.from)}時〜`, sub: `${dayWord(next.from, now)}・3時間で${formatChange(next.change)}hPa` },
    };
  }
  return { key: "pressure", label: "気圧", icon: "🌀", text: "穏やか", sub: "2日先まで", level: "normal" };
}

/** グラフ「気圧」 */
export function pressureChart(points: readonly HourPoint[], thresholds: Thresholds, now: number, item: WidgetItemValue) {
  const from = Math.floor(now / HOUR_MS) * HOUR_MS - CHART_BEFORE_MS;
  const to = from + CHART_BEFORE_MS + CHART_AFTER_MS;
  const fine = points.filter((p) => p.resolution === "fine" && p.pressure !== null && p.at >= from && p.at <= to);
  const bands = fineBands(points, thresholds)
    .filter((b) => b.to > from && b.from < to)
    .map((b): WidgetBand => ({ from: b.from, to: b.to, label: LEVEL_LABEL[b.level], strength: strengthOf(b), ...(b.level === "rise" ? { up: true } : {}) }));
  const value = pressureAt(points, now);
  const head = value !== null ? `気圧 ${Math.round(value)}hPa` : "気圧";
  const tail = item.level === "normal" ? "2日先まで穏やか" : `${item.text} ${item.sub ?? ""}`.trim();
  return {
    key: "pressure",
    title: `${head}・${tail}`,
    unit: "hPa",
    points: fine.map((p): [number, number] => [p.at, Math.round(p.pressure! * 10) / 10]),
    bands,
    days: pressureDays(points, thresholds, now),
  };
}

/**
 * 明日・明後日の気圧のまとめ(2026-12-03 ユーザー決定。大サイズで、グラフの右の日の欄に出す)。
 * 1行目: その日いちばん強い段階(注意以上は ⚠️)、2行目: その始まりの時刻、3行目: その日の気圧の幅。段階が無ければ「穏やか」。
 * 細かい予報が無い時間は、粗い予報(目安)も使う。
 */
export function pressureDays(points: readonly HourPoint[], thresholds: Thresholds, now: number): { label: string; lines: { text: string; tone?: "main" | "rain" | "sub" }[] }[] {
  const today = jstDayStart(now);
  const known = points.filter((p) => p.pressure !== null);
  const bands = toBands(judgeHours(known, thresholds), known);
  const days = [];
  for (const [offset, label] of [[1, "明日"], [2, "明後日"]] as const) {
    const from = today + offset * DAY_MS;
    const to = from + DAY_MS;
    const values = known.filter((p) => p.at >= from && p.at < to).map((p) => p.pressure!);
    if (values.length === 0) continue;
    const inDay = bands.filter((b) => b.to > from && b.from < to);
    const top = inDay.reduce<Band | null>((best, b) => (!best || LEVEL_RANK[b.level] > LEVEL_RANK[best.level] ? b : best), null);
    const range = `${Math.round(Math.min(...values))}〜${Math.round(Math.max(...values))}`;
    days.push({
      label,
      lines: top
        ? [
            { text: `${LEVEL_RANK[top.level] >= LEVEL_RANK.moderate ? "⚠️" : ""}${LEVEL_LABEL[top.level]}`, tone: "main" as const },
            { text: `${hourLabel(Math.max(top.from, from))}時〜`, tone: "sub" as const },
            { text: range, tone: "sub" as const },
          ]
        : [
            { text: "穏やか", tone: "main" as const },
            { text: "", tone: "sub" as const },
            { text: range, tone: "sub" as const },
          ],
    });
  }
  return days;
}

/** 天気の絵文字(夜の晴れは月) */
export function weatherEmoji(kind: WeatherKind | null, isDay: boolean | null): string {
  switch (kind) {
    case "clear":
      return isDay === false ? "🌙" : "☀️";
    case "partly":
      return isDay === false ? "☁️" : "⛅";
    case "cloudy":
      return "☁️";
    case "fog":
      return "🌫️";
    case "rain":
      return "☔";
    case "snow":
      return "❄️";
    case "thunder":
      return "⛈️";
    default:
      return "・";
  }
}

const temp = (v: number | null) => (v === null ? "—" : `${Math.round(v)}°`);

/**
 * 予報の段(大サイズの気圧のグラフの下。2026-12-03 ユーザー決定)。title に地点の名前(どこの天気か)を出す。
 * 3時間ごとの8欄(気圧のグラフにそろえ、今の2時間前を含む区切りから。その時刻からの3時間の天気と、その時刻の気温。
 * 過ぎた欄は薄く、今の欄は目立たせる)と、右に明日・明後日(天気と最高・最低)。
 * 降水確率と降水量も添える(2026-12-03 ユーザー決定): 降水確率は、欄はその3時間の中でいちばん高い値、日はその日の中でいちばん高い値。
 * 10% 単位で、さぶーるの画面と同じ Open-Meteo の通常の予報の値(気象庁のモデルには降水確率が無いため)。降水量は合計(mm)。
 * 予報の値が無い欄は出さない。
 */
export function weatherForecast(points: readonly HourPoint[], now: number, placeName = ""): WidgetForecast | null {
  const today = jstDayStart(now);
  const byTime = new Map(points.map((p) => [p.at, p]));
  const slots: WidgetForecast["slots"] = [];
  // 気圧のグラフ(今の2時間前から)にそろえ、その時刻を含む3時間の区切りから8欄(2026-12-03 ユーザー決定)
  const first = today + Math.floor((now - 2 * HOUR_MS - today) / (3 * HOUR_MS)) * 3 * HOUR_MS;
  for (let i = 0; i < SLOT_COUNT; i++) {
    const at = first + i * 3 * HOUR_MS;
    const h = jstHourOf(at);
    const block = [0, 1, 2].map((i) => byTime.get(at + i * HOUR_MS)).filter((p): p is HourPoint => !!p);
    if (block.length === 0) continue;
    const kind = summarizeDay(block.map((p) => p.weather))?.main ?? null;
    const rain = block.map((p) => p.precipitation).filter((v): v is number => v !== null);
    slots.push({
      at,
      // 0時は日付(気圧のグラフと同じ)
      label: h === 0 ? monthDay(at) : `${h}時`,
      icon: weatherEmoji(kind, block[0]!.isDay),
      lines: [
        { text: temp(block[0]!.temperature), tone: "main" },
        { text: popText(popBetween(points, at, at + 3 * HOUR_MS)), tone: "rain" },
        { text: rain.length ? mmText(rain.reduce((a, b) => a + b, 0)) : "", tone: "sub" },
      ],
      ...(at + 3 * HOUR_MS <= now ? { past: true } : {}),
      ...(at <= now && now < at + 3 * HOUR_MS ? { current: true } : {}),
    });
  }
  // 右に、明日と明後日(2026-12-03 ユーザー決定。試しに2日分)
  const summaries = summarizeDays(points);
  const days: WidgetForecast["days"] = [];
  for (const [offset, label] of [[1, "明日"], [2, "明後日"]] as const) {
    const day = summaries.find((d) => d.day === jstDayOf(today + offset * DAY_MS));
    if (!day) continue;
    days.push({
      label,
      icon: weatherEmoji(day.weather?.main ?? null, true),
      lines: [
        { text: `${temp(day.max)}/${temp(day.min)}`, tone: "main" },
        { text: popText(roundPop(day.popMax)), tone: "rain" },
        { text: day.precipitation === null ? "" : mmText(day.precipitation), tone: "sub" },
      ],
    });
  }
  if (slots.length === 0 && days.length === 0) return null;
  // 押すと、さぶーるの「天気」の画面を開く(2026-12-03 ユーザー決定)
  return { key: "weather", title: placeName ? `📍${placeName}` : null, subPath: "forecast/", slots, days };
}

/** 日本時間の「12/4」 */
function monthDay(at: number): string {
  const [, m, d] = jstDayOf(at).split("-");
  return `${Number(m)}/${Number(d)}`;
}

/** 降水確率の文字(値が無ければ空) */
function popText(pop: number | null): string {
  return pop === null ? "" : `${pop}%`;
}

/** 降水量の文字(0 は「0mm」、10mm 未満は小数1桁、それ以上は整数) */
export function mmText(mm: number): string {
  if (mm <= 0) return "0mm";
  return mm < 10 ? `${Math.round(mm * 10) / 10}mm` : `${Math.round(mm)}mm`;
}

/** ウィジェットに載せる値(地点が無ければ null) */
export function weatherWidget(points: readonly HourPoint[] | null, thresholds: Thresholds, now: number, placeName = ""): FeatureWidgetData | null {
  if (points === null) return null;
  const item = pressureItem(points, thresholds, now);
  if (points.length === 0) return { items: [item] };
  const situation = todaySituation(points, thresholds, now);
  const rank = situation === "passed" || situation === "calm" ? 0 : LEVEL_RANK[situation];
  const forecast = weatherForecast(points, now, placeName);
  return {
    items: [item],
    charts: [pressureChart(points, thresholds, now, item)],
    forecasts: forecast ? [forecast] : [],
    lines: [{ text: commentLine(situation, Math.round(jstDayStart(now) / DAY_MS)), priority: rank }],
  };
}
