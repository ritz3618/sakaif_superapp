/**
 * 体重の値の読み取り(手順5、引き継ぎメモ 13-6)。サーバーと画面の両方で使う。
 *
 * iPhone のショートカットは、ヘルスケアの体重を「日時 と 値」の行にして送る。ショートカットで JSON の配列を組むのは手間なので、
 * 1行に1件のテキスト(例: 「2026-12-05T07:12:00+09:00 72.6」)も、JSON({ samples: [{ at, kg }] } か { text: "行…" })も受け取る。
 * 日時に時差(+09:00 や Z)が付いていれば日本時間に直す。付いていなければ日本時間とみなす。
 */

export const WEIGHT_MIN = 10;
export const WEIGHT_MAX = 300;
export const BODY_FAT_MIN = 1;
export const BODY_FAT_MAX = 70;
/** 1回に受け取る件数の上限(初回に過去の分を送るときは、年ごと・月ごとに分けて送る) */
export const WEIGHT_SAMPLES_MAX = 1000;
const LB_TO_KG = 0.45359237;
const JST_OFFSET_MIN = 9 * 60;

export interface WeightSample {
  /** 日本時間の「YYYY-MM-DDTHH:MM」 */
  measuredAt: string;
  /** 日本時間の日付 */
  date: string;
  kg: number;
}

const DATE_TIME =
  /(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})日?(?:[T\s]+(午前|午後|AM\s*|PM\s*)?(\d{1,2})[:時](\d{2})(?::(\d{2})(?:\.\d+)?)?分?(\s*[AP]M)?)?\s*(Z|[+-]\d{2}:?\d{2})?/i;

const pad = (n: number) => String(n).padStart(2, "0");

/** 日時の文字を、日本時間の「YYYY-MM-DDTHH:MM」にする。読めなければ null */
export function toJstMinute(text: string): string | null {
  const m = DATE_TIME.exec(text);
  if (!m) return null;
  const [, y, mo, d, before, rawH = "0", mi = "0", s = "0", after, rawZone] = m;
  const zone = rawZone?.toUpperCase();
  // 12時間表示の iPhone は「午前7:12」「7:12 PM」の形で送るので、24時間に直す
  const half = (before ?? after ?? "").trim().toUpperCase();
  let h = Number(rawH);
  if (half && h > 12) return null;
  if (half === "午後" || half === "PM") h = (h % 12) + 12;
  else if (half === "午前" || half === "AM") h = h % 12;
  const fields = [Number(y), Number(mo), Number(d), h, Number(mi), Number(s)] as const;
  if (fields[1] < 1 || fields[1] > 12 || fields[2] < 1 || fields[2] > 31 || fields[3] > 23 || fields[4] > 59) return null;
  // いったん「その時刻を UTC とみなした値」を作り、時差を引いて本当の UTC にしてから、日本時間(+9時間)に直す
  let offsetMin = JST_OFFSET_MIN;
  if (zone === "Z") offsetMin = 0;
  else if (zone) {
    const sign = zone.startsWith("-") ? -1 : 1;
    const digits = zone.slice(1).replace(":", "");
    offsetMin = sign * (Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2, 4)));
  }
  const asUtc = Date.UTC(fields[0], fields[1] - 1, fields[2], fields[3], fields[4], fields[5]);
  const local = new Date(asUtc - offsetMin * 60_000 + JST_OFFSET_MIN * 60_000);
  // 2月30日のような、ありえない日付は受け付けない
  if (!zone && (local.getUTCMonth() + 1 !== fields[1] || local.getUTCDate() !== fields[2])) return null;
  return `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}T${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}`;
}

/** 体重の値(kg)。lb と書いてあれば kg に直す。範囲の外は null */
export function toKg(value: unknown): number | null {
  let n: number;
  let pounds = false;
  if (typeof value === "number") n = value;
  else if (typeof value === "string") {
    const m = /(\d+(?:[.,]\d+)?)\s*(kg|キロ|lbs?|ポンド)?/i.exec(value);
    if (!m) return null;
    n = Number(m[1]!.replace(",", "."));
    pounds = /^(lbs?|ポンド)$/i.test(m[2] ?? "");
  } else return null;
  if (!Number.isFinite(n)) return null;
  const kg = Math.round((pounds ? n * LB_TO_KG : n) * 100) / 100;
  return kg >= WEIGHT_MIN && kg <= WEIGHT_MAX ? kg : null;
}

/** 1行を「日時の部分」と「そのあと」に分ける(歩数などの読み取りでも使う)。日時が無ければ null */
export function splitDateLine(line: string): { at: string; rest: string } | null {
  const m = DATE_TIME.exec(line);
  return m ? { at: m[0], rest: line.slice(m.index + m[0].length) } : null;
}

function sampleOf(at: unknown, kg: unknown): WeightSample | null {
  const measuredAt = typeof at === "string" ? toJstMinute(at) : null;
  const value = toKg(kg);
  return measuredAt && value !== null ? { measuredAt, date: measuredAt.slice(0, 10), kg: value } : null;
}

/**
 * 送られてきた体重を読む。読めない行は数えて飛ばす(1行の書き損じで、全部を捨てないため)。
 * 同じ時刻の値が何度あっても、最後の1件にまとめる。
 */
export function parseWeightSamples(body: unknown): { samples: WeightSample[]; skipped: number } {
  // ショートカットの「URL の内容を取得」で、本文を JSON にして text の欄に行を入れたとき
  if (body && typeof body === "object" && !Array.isArray(body) && typeof (body as { text?: unknown }).text === "string") {
    return parseWeightSamples((body as { text: string }).text);
  }
  const found: (WeightSample | null)[] = [];
  const list = Array.isArray(body) ? body : body && typeof body === "object" ? (body as { samples?: unknown }).samples : null;
  if (Array.isArray(list)) {
    for (const item of list) {
      const o = (item ?? {}) as { at?: unknown; date?: unknown; kg?: unknown; value?: unknown };
      found.push(sampleOf(o.at ?? o.date, o.kg ?? o.value));
    }
  } else if (typeof body === "string") {
    for (const line of body.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const m = DATE_TIME.exec(line);
      found.push(m ? sampleOf(m[0], line.slice(m.index + m[0].length)) : null);
    }
  }
  const byTime = new Map<string, WeightSample>();
  for (const s of found) if (s) byTime.set(s.measuredAt, s);
  return {
    samples: [...byTime.values()].sort((a, b) => a.measuredAt.localeCompare(b.measuredAt)),
    skipped: found.filter((s) => s === null).length,
  };
}
