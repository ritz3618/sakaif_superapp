/**
 * 通知の文面の型(テンプレート)。実行時に AI は使わず、開発時に書いた型に値を差し込む(2026-12-01 ユーザー決定)。
 *
 * - 型は、通知の種類ごとに、タイトル1つと本文のパターン(10個)を持つ。本文は送るたびにランダムに1つ選ぶ
 *   (同じ種類の直前のパターンは避ける)。タイトルは短い事実で、キャラクターの口調にはしない。
 * - 差し込む値は {経過} のように波かっこで書く。名前は日本語のままでよい。
 * - 値が空文字で、その行がその値だけなら、行ごと消す(日によって無い行のため)。
 * - 機能の型は src/features/<フォルダ>/messages.ts に置き、server.ts の defineFeatureServer({ messages }) でつなぐ。
 *
 * サーバーとテストの両方から読むので、ここには実行環境に依存するコードを書かない。
 */

export interface MessageTemplate {
  /** タイトル(口調にしない、短い事実) */
  readonly title: string;
  /** 本文のパターン。改行は \n、空行は \n\n */
  readonly bodies: readonly string[];
}

/** 通知の種類(feature.ts の notifications の type)ごとの型 */
export type MessageSet = Readonly<Record<string, MessageTemplate>>;

/** 文字列の中の {名前} を取り出す型 */
type PlaceholdersIn<S extends string> = S extends `${string}{${infer K}}${infer Rest}` ? K | PlaceholdersIn<Rest> : never;

/** 型が必要とする差し込む値(名前 → 文字列)。名前を間違えると型チェックで止まる。 */
export type MessageValuesOf<T extends MessageTemplate> = Record<PlaceholdersIn<T["title"] | T["bodies"][number]>, string>;

export type MessageValues = Readonly<Record<string, string>>;

/** 文面の型を書くための関数(型を付けるだけで、何もしない)。 */
export function defineMessages<const T extends MessageSet>(messages: T): T {
  return messages;
}

/** 1つの種類に用意するパターンの数(2026-12-01 ユーザー決定) */
export const MESSAGE_PATTERN_COUNT = 10;

const PLACEHOLDER = /\{([^{}\s]+)\}/g;

/** 文字列の中の差し込む値の名前(出てきた順、重複なし) */
export function placeholdersOf(text: string): string[] {
  return [...new Set([...text.matchAll(PLACEHOLDER)].map((m) => m[1]!))];
}

/** 型(タイトルとすべての本文)が使う値の名前 */
export function templatePlaceholders(template: MessageTemplate): string[] {
  return [...new Set([template.title, ...template.bodies].flatMap(placeholdersOf))];
}

/** 値が足りないときのエラー(どの名前が足りないかを持つ) */
export class MissingMessageValueError extends Error {
  constructor(readonly names: readonly string[]) {
    super(`通知の文面に差し込む値が足りません: ${names.join("、")}`);
    this.name = "MissingMessageValueError";
  }
}

/** 型が使う値のうち、渡されていない名前 */
export function missingValues(template: MessageTemplate, values: MessageValues): string[] {
  return templatePlaceholders(template).filter((name) => typeof values[name] !== "string");
}

/** 1つの文字列に値を差し込む。空の値だけの行は、行ごと消す。 */
export function fillTemplate(text: string, values: MessageValues): string {
  const missing = placeholdersOf(text).filter((name) => typeof values[name] !== "string");
  if (missing.length > 0) throw new MissingMessageValueError(missing);
  return text
    .split("\n")
    .filter((line) => {
      const only = /^\s*\{([^{}\s]+)\}\s*$/.exec(line);
      return !only || values[only[1]!] !== "";
    })
    .map((line) => line.replace(PLACEHOLDER, (_, name: string) => values[name]!))
    .join("\n");
}

/** パターンを選ぶ。直前に使ったパターン(previous)は、ほかに候補があれば避ける。 */
export function pickPattern(count: number, previous: number | null, random: () => number = Math.random): number {
  if (count <= 1) return 0;
  const avoid = previous !== null && previous >= 0 && previous < count;
  const n = Math.floor(random() * (avoid ? count - 1 : count));
  return avoid && n >= previous ? n + 1 : n;
}

/** 選んだパターンで、タイトルと本文を作る */
export function renderMessage(
  template: MessageTemplate,
  pattern: number,
  values: MessageValues,
): { title: string; body: string } {
  const body = template.bodies[pattern];
  if (body === undefined) throw new Error(`通知の文面のパターン ${pattern} がありません`);
  return { title: fillTemplate(template.title, values), body: fillTemplate(body, values) };
}

/** 文面で使わない絵文字(赤ちゃんとハート。2026-12-01 ユーザー決定。哺乳瓶🍼は使ってよい) */
const FORBIDDEN_EMOJI =
  /[\u{1F476}\u{1F47C}\u{1F931}\u{1F60D}\u{1FAC3}\u{1FAC4}❤♥\u{1F493}-\u{1F49F}\u{1F5A4}\u{1F90D}\u{1F90E}\u{1F9E1}\u{1FA75}-\u{1FA77}\u{1F48C}\u{1F48B}\u{1F618}\u{1F63B}\u{1F970}\u{1FAF6}]/u;

/**
 * 文面の型の決まり(テストで確認する)。誤りをメッセージの配列で返す(空なら問題なし)。
 * - パターンは10個で、重複しない
 * - 赤ちゃん・ハートの絵文字を使わない。「:smile:」のような書き方をしない
 * - 一人称は「ﾎﾞｸ」(半角カナ)。全角の「ボク」「僕」は使わない
 */
export function messageProblems(name: string, template: MessageTemplate): string[] {
  const problems: string[] = [];
  if (template.bodies.length !== MESSAGE_PATTERN_COUNT) {
    problems.push(`${name}: 本文のパターンが ${template.bodies.length} 個です(${MESSAGE_PATTERN_COUNT} 個にします)`);
  }
  if (new Set(template.bodies).size !== template.bodies.length) problems.push(`${name}: 同じパターンがあります`);
  if (!template.title.trim()) problems.push(`${name}: タイトルが空です`);
  template.bodies.forEach((body, i) => {
    const label = `${name} の ${i + 1} 番`;
    if (FORBIDDEN_EMOJI.test(body)) problems.push(`${label}: 赤ちゃんかハートの絵文字があります`);
    if (/:[a-z0-9_+-]+:/i.test(body)) problems.push(`${label}: 「:smile:」のような書き方があります`);
    if (/ボク|僕/.test(body)) problems.push(`${label}: 一人称は「ﾎﾞｸ」(半角カナ)にします`);
    if (!body.trim()) problems.push(`${label}: 空です`);
  });
  return problems;
}
