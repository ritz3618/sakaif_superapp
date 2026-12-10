/**
 * ヘルスケアとの食事のデータのやりとり(2026-12-10。ユーザー指定)。サーバーと画面の両方で使う。
 *
 * Web アプリはヘルスケアを直接読み書きできないので、体重・歩数と同じく iPhone のショートカットを間に入れる(合言葉も同じ)。
 *
 * 取り込み(ヘルスケア → SABU6): カロミルなどが書いた「摂取エネルギー・タンパク質・脂質・炭水化物」を、
 *   「ヘルスケアサンプルを検索」(ソースで絞り、グループ化は「日」)で1日の合計にして、種類ごとに送る(POST /intake?type=)。
 *   同じ日は最新の合計で上書きする(何度送っても増えない)。
 *   使い方: SABU6 で食事を記録した日は SABU6 の記録を使い、記録の無い日だけ取り込んだ合計を使う(二重に数えない)。
 *   1日の画面には、読むだけの1行「カロミルなどから取り込んだ合計」として出す(何を食べたかは無いので、食品の記録にはしない)。
 *
 * 書き込み(SABU6 → ヘルスケア): ショートカットの「ヘルスケアサンプルを記録」は足すことしかできず、
 *   前に書いた値を消す動作も見つからなかった。そこで、その日が終わって2日後の朝に、1日の合計を1回だけ書く
 *   (前の日を直すことがあるため。ユーザー決定)。書いた日と値を覚えておき、二度は書かない。
 *   書いたあとで記録を直したら、1日の画面で「ヘルスケアの値とずれている」と知らせる。
 *   書き始める日(health_export_from)より前は書かない(前の日は、カロミルなどがもう書いているため)。
 *   すぐ書きたい日は、1日の画面の「今すぐヘルスケアに書く」で、同じショートカットをその日付を渡して動かす
 *   (shortcuts://run-shortcut。ユーザー指定)。書いた日は覚えるので、2日後の朝にもう一度書くことはない。
 */
import { splitDateLine, toJstMinute } from "./weight";
import type { Nutrients } from "./types";

export const INTAKE_TYPES = ["kcal", "protein", "fat", "carbs"] as const;
export type IntakeType = (typeof INTAKE_TYPES)[number];

export function isIntakeType(value: unknown): value is IntakeType {
  return typeof value === "string" && (INTAKE_TYPES as readonly string[]).includes(value);
}

/** 1日の合計として受け付ける上限 */
export const MAX: Record<IntakeType, number> = { kcal: 20_000, protein: 2_000, fat: 2_000, carbs: 4_000 };

/** 1回に受け取る日数の上限(1年分と少し) */
export const INTAKE_SAMPLES_MAX = 400;

/** 書き込み: その日が終わって何日後の朝に書くか(今日 − 2日 の日まで書く) */
export const EXPORT_DELAY_DAYS = 2;
/** 書き込み: ショートカットが動かなかった日があっても、さかのぼって書く日数 */
export const EXPORT_CATCH_UP_DAYS = 30;

export interface IntakeSample {
  date: string;
  value: number;
}

/** 値の文字を数にする。「2,150 kcal」の , は桁の区切り。kJ は kcal に直す。g・mg も読む。範囲の外は null */
export function toIntakeValue(type: IntakeType, value: unknown): number | null {
  let n: number;
  if (typeof value === "number") n = value;
  else if (typeof value === "string") {
    if (/^\s*[-−]/.test(value)) return null;
    const m = /(\d[\d,]*(?:\.\d+)?)\s*(kcal|キロカロリー|kj|キロジュール|cal|mg|g|グラム)?/i.exec(value);
    if (!m) return null;
    n = Number(m[1]!.replace(/,/g, ""));
    const unit = (m[2] ?? "").toLowerCase();
    if (type === "kcal" && (unit === "kj" || unit === "キロジュール")) n /= 4.184;
    if (type !== "kcal" && unit === "mg") n /= 1000;
  } else return null;
  if (!Number.isFinite(n) || n < 0 || n > MAX[type]) return null;
  return Math.round(n * 10) / 10;
}

/**
 * 送られてきた行(「日付 値」を1行に1日)を読む。読めない行は数えて飛ばす。
 * 同じ日付が何行もあるときは足す(グループ化せずに送った、1件ずつのサンプルでも使えるように)。
 */
export function parseIntakeSamples(type: IntakeType, body: unknown): { samples: IntakeSample[]; skipped: number } {
  if (body && typeof body === "object" && !Array.isArray(body) && typeof (body as { text?: unknown }).text === "string") {
    return parseIntakeSamples(type, (body as { text: string }).text);
  }
  const byDate = new Map<string, number>();
  let skipped = 0;
  const add = (at: unknown, raw: unknown) => {
    const minute = typeof at === "string" ? toJstMinute(at) : null;
    const value = toIntakeValue(type, raw);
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
  const samples = [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, value]) => ({ date, value: Math.round(value * 10) / 10 }))
    .filter((s) => s.value <= MAX[type]);
  return { samples, skipped };
}

/** 取り込んだ1日の合計(種類ごとに、送られていなければ null) */
export interface HealthIntakeDay {
  date: string;
  kcal: number | null;
  protein: number | null;
  fat: number | null;
  carbs: number | null;
}

/** 取り込んだ合計を、計算に使う栄養の値にする(カロリーが無い日は使わない) */
export function importedNutrients(day: HealthIntakeDay | undefined): Nutrients | null {
  if (!day || day.kcal === null) return null;
  return { kcal: day.kcal, protein: day.protein ?? 0, fat: day.fat ?? 0, carbs: day.carbs ?? 0 };
}

/** 書き込み: 書く日の範囲(書き始める日〜今日 − 2日。さかのぼるのは30日まで)。書く日が無ければ null */
export function exportRange(today: string, from: string | null, addDays: (date: string, n: number) => string): { from: string; to: string } | null {
  if (!from) return null;
  const to = addDays(today, -EXPORT_DELAY_DAYS);
  const earliest = addDays(to, -(EXPORT_CATCH_UP_DAYS - 1));
  const start = from > earliest ? from : earliest;
  return start <= to ? { from: start, to } : null;
}

/** ヘルスケアに書くショートカットの名前(1日の画面のボタンが、この名前で動かす) */
export const EXPORT_SHORTCUT_NAME = "SABU6 ヘルスケアに書く";

/** 1日の画面のボタン: その日を渡して、ヘルスケアに書くショートカットを動かす URL */
export function exportShortcutUrl(date: string): string {
  return `shortcuts://run-shortcut?name=${encodeURIComponent(EXPORT_SHORTCUT_NAME)}&input=text&text=${date}`;
}

/** 1日だけすぐ書くとき: 書ける日か(終わった日で、書き始める日より後)。書けなければ理由 */
export function exportOneProblem(date: string, today: string, from: string | null): string | null {
  if (!from) return "SABU6 の食事記録の設定で「ヘルスケアに書き始める日」を決めてください";
  if (date >= today) return "まだ終わっていない日は書けません";
  if (date < from) return `書き始める日(${from})より前の日は書きません(カロミルなどが書いた分と二重になるため)`;
  return null;
}

/** ショートカットが書く1日分(at はヘルスケアに書く日時。その日の 12:00) */
export interface ExportDay extends Nutrients {
  date: string;
  at: string;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export function exportDay(date: string, intake: Nutrients): ExportDay {
  return { date, at: `${date} 12:00`, kcal: Math.round(intake.kcal), protein: round1(intake.protein), fat: round1(intake.fat), carbs: round1(intake.carbs) };
}

/** 書いた日の、書いたあとの直しの差(ヘルスケアの方が多ければ正)。1 kcal 未満の差は無視して null */
export function sentGap(sentKcal: number | null, nowKcal: number): number | null {
  if (sentKcal === null) return null;
  const gap = Math.round(sentKcal - nowKcal);
  return gap === 0 ? null : gap;
}

/** 書いたことを知らせる文字(ショートカットが送り返す)。「日付:kcal:P:F:C」を ; でつなぐ */
export function ackText(days: readonly ExportDay[]): string {
  return days.map((d) => [d.date, d.kcal, d.protein, d.fat, d.carbs].join(":")).join(";");
}

export function parseAck(text: unknown): ExportDay[] {
  if (typeof text !== "string") return [];
  const days: ExportDay[] = [];
  for (const part of text.split(";")) {
    const [date, ...rest] = part.trim().split(":");
    const values = rest.map(Number);
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || values.length !== 4 || values.some((v) => !Number.isFinite(v) || v < 0)) continue;
    days.push(exportDay(date, { kcal: values[0]!, protein: values[1]!, fat: values[2]!, carbs: values[3]! }));
  }
  return days;
}
