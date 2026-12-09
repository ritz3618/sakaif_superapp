/**
 * 歩数などの受け取りと、消費カロリーの目安(ユーザー指定 2026-12-09)。サーバーと画面の両方で使う。
 *
 * 受け取り: iPhone のショートカットが、ヘルスケアの「歩数」「歩行+ランニングの距離」「アクティブエネルギー」を、
 * 1日ごとの合計(「ヘルスケアサンプルを検索」のグループ化を「日」)にして「日付 値」の行で送る(体重と同じ合言葉)。
 * 同じ日を何度送っても、最新の合計で上書きする(朝に送った途中の値は、夜に送った値で置き換わる)。
 *
 * 標準的な維持カロリー = 推定基礎代謝 × 活動レベルの係数(5段階。下の ACTIVITY_LEVELS)。記録から出す値は「推定維持カロリー」。
 *   公的な身体活動レベル(「日本人の食事摂取基準(2025年版)」、18〜64歳: 1.50・1.75・2.00 の 3 段階)は
 *   https://www.mhlw.go.jp/content/10904750/001316465.pdf 。18歳未満は、子どもの値と基礎代謝の式が別なので出さない。
 * 歩行による推定消費カロリー = 3 メッツ ×(歩数 ÷ 1,000 × 10 分)× 体重。
 *   「健康づくりのための身体活動・運動ガイド2023」(厚生労働省): 歩行は 3 メッツ、10 分の歩行はおよそ 1,000 歩、
 *   身体活動のエネルギー消費量(kcal)は メッツ × 時間(h)× 体重(kg) で推定できる。 https://www.mhlw.go.jp/content/001194020.pdf
 *   この値は、安静にしていても使う分を含む。活動レベルの係数の中にも歩行は含まれているので、維持カロリーに足さない(内訳の目安)。
 */
import { splitDateLine, toJstMinute } from "./weight";

export const ACTIVITY_TYPES = ["steps", "distance", "active"] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];

export function isActivityType(value: unknown): value is ActivityType {
  return typeof value === "string" && (ACTIVITY_TYPES as readonly string[]).includes(value);
}

/** 種類ごとの、受け付ける範囲(1日の合計) */
const RANGES: Record<ActivityType, { min: number; max: number }> = {
  steps: { min: 0, max: 200_000 },
  distance: { min: 0, max: 300 },
  active: { min: 0, max: 20_000 },
};

/** 1回に受け取る日数の上限 */
export const ACTIVITY_SAMPLES_MAX = 400;

export interface ActivitySample {
  date: string;
  value: number;
}

/** 値の文字を数にする。歩数の「8,532」の , は桁の区切り。距離は m・mi を km に直す。範囲の外は null */
export function toActivityValue(type: ActivityType, value: unknown): number | null {
  let n: number;
  if (typeof value === "number") n = value;
  else if (typeof value === "string") {
    const m = /(\d[\d,]*(?:\.\d+)?)\s*(km|キロメートル|mi|マイル|m|メートル|kcal|cal)?/i.exec(value);
    if (!m) return null;
    n = Number(m[1]!.replace(/,/g, ""));
    const unit = (m[2] ?? "").toLowerCase();
    if (type === "distance" && (unit === "m" || unit === "メートル")) n /= 1000;
    if (type === "distance" && (unit === "mi" || unit === "マイル")) n *= 1.609344;
  } else return null;
  if (!Number.isFinite(n)) return null;
  const { min, max } = RANGES[type];
  if (n < min || n > max) return null;
  return type === "steps" ? Math.round(n) : Math.round(n * 100) / 100;
}

/**
 * 送られてきた行を読む。読めない行は数えて飛ばす。
 * 同じ日付が何行もあるときは足す(グループ化せずに送った、1件ずつのサンプルでも使えるように)。
 */
export function parseActivitySamples(type: ActivityType, body: unknown): { samples: ActivitySample[]; skipped: number } {
  if (body && typeof body === "object" && !Array.isArray(body) && typeof (body as { text?: unknown }).text === "string") {
    return parseActivitySamples(type, (body as { text: string }).text);
  }
  const byDate = new Map<string, number>();
  let skipped = 0;
  const add = (at: unknown, raw: unknown) => {
    const minute = typeof at === "string" ? toJstMinute(at) : null;
    const value = toActivityValue(type, raw);
    if (!minute || value === null) {
      skipped += 1;
      return;
    }
    const date = minute.slice(0, 10);
    byDate.set(date, (byDate.get(date) ?? 0) + value);
  };
  if (Array.isArray(body)) {
    for (const item of body) {
      const o = (item ?? {}) as { date?: unknown; at?: unknown; value?: unknown };
      add(o.date ?? o.at, o.value);
    }
  } else if (typeof body === "string") {
    for (const line of body.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const parts = splitDateLine(line);
      if (parts) add(parts.at, parts.rest);
      else skipped += 1;
    }
  }
  const { max } = RANGES[type];
  const samples = [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, value]) => ({ date, value: type === "steps" ? Math.round(value) : Math.round(value * 100) / 100 }))
    .filter((s) => s.value <= max);
  return { samples, skipped };
}

/**
 * 活動レベル(5段階。ユーザー指定 2026-12-09)。ミフリン・セント・ジョア式などの計算サイトで広く使われる係数
 * (1.2・1.375・1.55・1.725・1.9)。2026-12-09 に調べた範囲では、この係数の元の文献は確かめられなかった
 * (McArdle・Katch の運動生理学の教科書や FAO/WHO が元とする説明があるが、どれも出典の頁が示されていない)。
 * 公的な値(食事摂取基準 2025 の身体活動レベル)は 3 段階で、いちばん低い段階でも 1.50(18〜64歳)。
 * この係数の「ほとんど運動しない 1.2」は、それより低い。だから「標準的な維持カロリー」は参考値で、
 * 記録から出す「推定維持カロリー」を主に見せる。年齢で係数は変えない(計算サイトの慣例)。
 * 以前の 3 段階の値(low・normal・high)は、説明の近い段階として読む(保存されている値は書き換えない)。
 */
export const ACTIVITY_LEVELS = [
  { id: "sedentary", label: "ほとんど運動しない", factor: 1.2, note: "座り仕事が中心で、運動の習慣はない" },
  { id: "light", label: "軽い", factor: 1.375, note: "軽い運動を週1〜3日、または通勤や家事でよく歩く" },
  { id: "moderate", label: "中くらい", factor: 1.55, note: "中くらいの運動を週3〜5日、または立ち仕事・移動の多い仕事" },
  { id: "active", label: "高い", factor: 1.725, note: "激しい運動を週6〜7日" },
  { id: "very_active", label: "とても高い", factor: 1.9, note: "毎日の激しい運動や、体を使う仕事" },
] as const;
export type ActivityLevel = (typeof ACTIVITY_LEVELS)[number]["id"];
export const DEFAULT_ACTIVITY_LEVEL: ActivityLevel = "light";

/** 以前の 3 段階(食事摂取基準の区分)の値を、説明の近い段階に読み替える */
const LEGACY_LEVELS: Record<string, ActivityLevel> = { low: "sedentary", normal: "light", high: "moderate" };

export function isActivityLevel(value: unknown): value is ActivityLevel {
  return ACTIVITY_LEVELS.some((l) => l.id === value);
}

/** 保存されている値を、今の段階にする(以前の値は読み替え、分からなければ既定) */
export function toActivityLevel(value: unknown): ActivityLevel {
  if (isActivityLevel(value)) return value;
  return (typeof value === "string" ? LEGACY_LEVELS[value] : undefined) ?? DEFAULT_ACTIVITY_LEVEL;
}

/** 活動レベルの係数。18 歳未満は null(子どもは基礎代謝の式も係数も別なので出さない) */
export function activityFactor(level: ActivityLevel, age: number | null): number | null {
  if (age !== null && age < 18) return null;
  return ACTIVITY_LEVELS.find((l) => l.id === level)!.factor;
}

/** 歩行の強度(メッツ)と、1,000 歩あたりの分 */
export const WALKING_METS = 3;

/**
 * 1日の歩数の目安(身体活動・運動ガイド2023。成人は 8,000 歩以上、高齢者は 6,000 歩以上が目安。
 * https://www.mhlw.go.jp/content/001194020.pdf)。ガイドの「高齢者」は 65 歳以上。年齢がわからなければ成人の値。
 */
export const STEPS_GOAL_ADULT = 8000;
export const STEPS_GOAL_OLDER = 6000;
export const STEPS_SOURCE_URL = "https://www.mhlw.go.jp/content/001194020.pdf";

export function stepsGoal(age: number | null): number {
  return age !== null && age >= 65 ? STEPS_GOAL_OLDER : STEPS_GOAL_ADULT;
}
export const MINUTES_PER_1000_STEPS = 10;

/** 歩数から、歩いた時間(分)の目安 */
export function walkingMinutes(steps: number): number {
  return Math.round((steps / 1000) * MINUTES_PER_1000_STEPS);
}

/** 歩行による推定消費カロリー(kcal)= メッツ × 時間(h)× 体重(kg) */
export function walkingKcal(steps: number, weightKg: number): number {
  return Math.round(WALKING_METS * ((steps / 1000) * MINUTES_PER_1000_STEPS) / 60 * weightKg);
}
