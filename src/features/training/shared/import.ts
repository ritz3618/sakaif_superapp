/**
 * 今のアプリ(筋トレMEMO)の過去の記録を取り込むファイルの形(2026-12-16)。
 * 今のアプリは記録を外に出せないので、ユーザーから受け取った記録の画像を Claude が読み取り、このファイルにした。
 * ファイルには本人の記録が入るので、リポジトリには入れない(共通メモ 0-1)。
 *
 *   { "format": "sabu6-training-import", "version": 1,
 *     "days": [ { "date": "YYYY-MM-DD", "exercises": [ { "exerciseId": "bench_press", "sets": [[重さ | null, 回数], …] } ] } ] }
 *
 * 重さ null は自重(加重なし)、または重さの無いセット。ダンベルは両手の合計、片側の種目は片側の重さ(今のアプリと同じ入れ方)。
 */
import type { ImportDay } from "./types";

export const IMPORT_FORMAT = "sabu6-training-import";
export const IMPORT_VERSION = 1;

/** 1回に送る量(サーバーの1回の処理を短くするため) */
export const IMPORT_CHUNK_DAYS = 30;
export const IMPORT_CHUNK_SETS = 1500;

export interface ParsedImport {
  days: ImportDay[];
  sets: number;
  from: string;
  to: string;
  /** 一覧に無い種目(あれば取り込めない) */
  unknown: string[];
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** ファイルの中身を読む。形が違えば、その理由の文を投げる */
export function parseImportFile(text: string, known: (exerciseId: string) => boolean): ParsedImport {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error("ファイルを読めませんでした(JSON ではありません)");
  }
  const root = json as { format?: unknown; version?: unknown; days?: unknown };
  if (!root || root.format !== IMPORT_FORMAT || root.version !== IMPORT_VERSION || !Array.isArray(root.days)) {
    throw new Error("筋トレ記録の取り込みファイルではありません");
  }
  const days: ImportDay[] = [];
  const unknown = new Set<string>();
  let sets = 0;
  for (const d of root.days as ImportDay[]) {
    if (!d || typeof d.date !== "string" || !DATE.test(d.date) || !Array.isArray(d.exercises)) throw new Error("日付の形が違う日があります");
    for (const e of d.exercises) {
      if (!e || typeof e.exerciseId !== "string" || !Array.isArray(e.sets)) throw new Error(`${d.date} の種目の形が違います`);
      if (!known(e.exerciseId)) unknown.add(e.exerciseId);
      for (const s of e.sets) {
        if (!Array.isArray(s) || s.length !== 2 || (s[0] !== null && typeof s[0] !== "number") || typeof s[1] !== "number" || s[1] <= 0) {
          throw new Error(`${d.date} のセットの形が違います`);
        }
      }
      sets += e.sets.length;
    }
    days.push(d);
  }
  if (days.length === 0) throw new Error("記録が入っていません");
  const dates = days.map((d) => d.date).sort();
  return { days, sets, from: dates[0]!, to: dates.at(-1)!, unknown: [...unknown] };
}

/** 送る単位に分ける(日の途中では分けない) */
export function importChunks(days: readonly ImportDay[]): ImportDay[][] {
  const chunks: ImportDay[][] = [];
  let current: ImportDay[] = [];
  let count = 0;
  for (const d of days) {
    const n = d.exercises.reduce((s, e) => s + e.sets.length, 0);
    if (current.length > 0 && (current.length >= IMPORT_CHUNK_DAYS || count + n > IMPORT_CHUNK_SETS)) {
      chunks.push(current);
      current = [];
      count = 0;
    }
    current.push(d);
    count += n;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}
