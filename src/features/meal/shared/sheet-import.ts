/**
 * スプレッドシートの食事の記録(カロミルなどで記録してきた1日の合計)を、貼り付けて取り込む(2026-12-10。ユーザー指定)。
 *
 * - スプレッドシートを見出しの行ごとコピーして貼る。タブ区切り(スプレッドシートからのコピー)と、CSV(カンマ区切り。"…" で囲んだ値)を読む。
 * - 列は見出しの名前で探す: 「日付」・「たんぱく質(タンパク質)…記録」・「脂質…記録」・「炭水化物…記録」・「…記録(kcal)」・「筋トレ(運動)」。
 *   目標の列は使わない。kcal の列が無いときは、PFC から計算する(4・9・4 kcal/g)。
 * - たんぱく質・脂質・炭水化物が全部空の日は、記録の無い日として飛ばす。
 * - 筋トレの列に印(⚪︎・○・有 など。空と「無・なし・×・-・0」以外)がある日は「運動した」にする。印の無い日は何もしない
 *   (SABU6 で押した「運動した」は消さない)。
 * - 取り込んだ合計は meal_health_intake に入れる(ヘルスケアから取り込んだ分と同じ扱い。SABU6 で記録した日は SABU6 の記録を使う)。
 * - 目標(2026-12-10 追加。ユーザー指定): 「たんぱく質…目標」「脂質…目標」「炭水化物…目標」「…目標(kcal)」の列があれば、
 *   目標が変わった日ごとに1行の目標にする(その日から有効。毎日の行にはしない)。SABU6 で決めた目標の最初の日より前だけを入れ、
 *   SABU6 で決めた目標は変えない(server/health.ts)。
 */
import { MAX } from "./health";

export interface SheetDay {
  date: string;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
}

export interface SheetImport {
  /** 食事の合計がある日(日付順) */
  days: SheetDay[];
  /** 目標が変わった日と、その日からの目標(日付順) */
  goals: SheetDay[];
  /** 筋トレ・運動の印がある日(日付順) */
  exercised: string[];
  /** 読めなかった行(先頭の数件) */
  problems: string[];
}

/** 取り込んだ目標の印(meal_goals.template)。取り込み直すときと、取り込んだ分を消すときに使う */
export const SHEET_GOAL_TEMPLATE = "sheet";

/** 1回に取り込める日数(3年分と少し) */
export const SHEET_IMPORT_MAX_DAYS = 1500;

const NO_MARKS = new Set(["無", "なし", "無し", "×", "✕", "x", "X", "-", "ー", "0", "false", "FALSE", "いいえ"]);

/** 1行をセルに分ける(タブがあればタブ区切り、無ければ CSV) */
function splitRow(line: string): string[] {
  if (line.includes("\t")) return line.split("\t").map((c) => c.trim());
  const cells: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      cells.push(cell.trim());
      cell = "";
    } else cell += ch;
  }
  cells.push(cell.trim());
  return cells;
}

/** 2024/08/01・2024-8-1・2024.08.01 → 2024-08-01(無い日付は null) */
export function sheetDate(text: string): string | null {
  const m = /^(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})$/.exec(text.trim());
  if (!m) return null;
  const date = `${m[1]}-${m[2]!.padStart(2, "0")}-${m[3]!.padStart(2, "0")}`;
  const d = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === date ? date : null;
}

/** "2,588" → 2588。空は null。数でなければ NaN */
function sheetNumber(text: string | undefined): number | null {
  const t = (text ?? "").replace(/[,，\s]/g, "");
  if (t === "") return null;
  return /^\d+(\.\d+)?$/.test(t) ? Number(t) : Number.NaN;
}

interface Columns {
  date: number;
  protein: number;
  fat: number;
  carbs: number;
  kcal: number | null;
  exercise: number | null;
  goal: { protein: number; fat: number; carbs: number; kcal: number | null } | null;
}

function findColumns(cells: string[]): Columns | null {
  const at = (test: (c: string) => boolean) => {
    const i = cells.findIndex(test);
    return i < 0 ? null : i;
  };
  const record = (c: string) => c.includes("記録") || c.includes("実績");
  const date = at((c) => c.includes("日付"));
  const protein = at((c) => (c.includes("タンパク質") || c.includes("たんぱく質")) && record(c));
  const fat = at((c) => c.includes("脂質") && record(c));
  const carbs = at((c) => c.includes("炭水化物") && record(c));
  if (date === null || protein === null || fat === null || carbs === null) return null;
  const target = (c: string) => c.includes("目標");
  const goalProtein = at((c) => (c.includes("タンパク質") || c.includes("たんぱく質")) && target(c));
  const goalFat = at((c) => c.includes("脂質") && target(c));
  const goalCarbs = at((c) => c.includes("炭水化物") && target(c));
  const goalKcal = at((c) => (c.toLowerCase().includes("kcal") || c.includes("カロリー")) && target(c));
  return {
    date,
    protein,
    fat,
    carbs,
    kcal: at((c) => (c.toLowerCase().includes("kcal") || c.includes("カロリー")) && record(c)),
    exercise: at((c) => c.includes("筋トレ") || c.includes("運動")),
    goal: goalProtein !== null && goalFat !== null && goalCarbs !== null ? { protein: goalProtein, fat: goalFat, carbs: goalCarbs, kcal: goalKcal } : null,
  };
}

export function parseSheet(text: string): SheetImport | { error: string } {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== "");
  let columns: Columns | null = null;
  const days = new Map<string, SheetDay>();
  const goalDays = new Map<string, SheetDay>();
  const exercised = new Set<string>();
  const problems: string[] = [];
  let lineNo = 0;
  for (const line of lines) {
    lineNo++;
    const cells = splitRow(line);
    if (!columns) {
      columns = findColumns(cells);
      continue;
    }
    const date = sheetDate(cells[columns.date] ?? "");
    if (!date) {
      if ((cells[columns.date] ?? "") !== "") problems.push(`${lineNo}行目: 日付が読めません(${cells[columns.date]})`);
      continue;
    }
    const goal = columns.goal && readNutrients(cells, columns.goal);
    if (goal && goal !== "bad") goalDays.set(date, { date, ...goal });

    const mark = (columns.exercise !== null ? cells[columns.exercise] : "") ?? "";
    if (mark !== "" && !NO_MARKS.has(mark)) exercised.add(date);

    const p = sheetNumber(cells[columns.protein]);
    const f = sheetNumber(cells[columns.fat]);
    const c = sheetNumber(cells[columns.carbs]);
    if (p === null && f === null && c === null) continue;
    const k = columns.kcal !== null ? sheetNumber(cells[columns.kcal]) : null;
    const values = [p ?? 0, f ?? 0, c ?? 0, k ?? 0];
    if (values.some((v) => Number.isNaN(v))) {
      problems.push(`${lineNo}行目(${date}): 数が読めません`);
      continue;
    }
    const protein = p ?? 0;
    const fat = f ?? 0;
    const carbs = c ?? 0;
    const kcal = k ?? protein * 4 + fat * 9 + carbs * 4;
    if (kcal > MAX.kcal || protein > MAX.protein || fat > MAX.fat || carbs > MAX.carbs) {
      problems.push(`${lineNo}行目(${date}): 値が大きすぎます`);
      continue;
    }
    const round1 = (v: number) => Math.round(v * 10) / 10;
    days.set(date, { date, kcal: round1(kcal), protein: round1(protein), fat: round1(fat), carbs: round1(carbs) });
  }
  if (!columns) {
    return { error: "見出しの行が見つかりません。「日付」「タンパク質記録」「脂質記録」「炭水化物記録」の列を含めて、見出しの行ごと貼り付けてください" };
  }
  if (days.size === 0 && exercised.size === 0 && goalDays.size === 0) return { error: "取り込める日がありません" };
  if (days.size > SHEET_IMPORT_MAX_DAYS) return { error: `1回に取り込めるのは${SHEET_IMPORT_MAX_DAYS}日分までです(${days.size}日分あります)` };
  return {
    days: [...days.values()].sort((a, b) => a.date.localeCompare(b.date)),
    goals: goalChanges([...goalDays.values()].sort((a, b) => a.date.localeCompare(b.date))),
    exercised: [...exercised].sort(),
    problems: problems.slice(0, 5),
  };
}

/** 目標の列を読む(空なら null、数でない・大きすぎるときは "bad") */
function readNutrients(cells: string[], at: { protein: number; fat: number; carbs: number; kcal: number | null }): Omit<SheetDay, "date"> | null | "bad" {
  const p = sheetNumber(cells[at.protein]);
  const f = sheetNumber(cells[at.fat]);
  const c = sheetNumber(cells[at.carbs]);
  if (p === null || f === null || c === null) return null;
  const k = at.kcal !== null ? sheetNumber(cells[at.kcal]) : null;
  if ([p, f, c, k ?? 0].some((v) => Number.isNaN(v))) return "bad";
  const kcal = k ?? p * 4 + f * 9 + c * 4;
  if (kcal > MAX.kcal || p > MAX.protein || f > MAX.fat || c > MAX.carbs) return "bad";
  const round1 = (v: number) => Math.round(v * 10) / 10;
  return { kcal: round1(kcal), protein: round1(p), fat: round1(f), carbs: round1(c) };
}

/** 毎日の目標から、変わった日だけを残す */
export function goalChanges(days: readonly SheetDay[]): SheetDay[] {
  const same = (a: SheetDay, b: SheetDay) => a.kcal === b.kcal && a.protein === b.protein && a.fat === b.fat && a.carbs === b.carbs;
  return days.filter((d, i) => i === 0 || !same(d, days[i - 1]!));
}

/** 取り込む前の確認の文 */
export function sheetSummary(result: SheetImport): string {
  const parts: string[] = [];
  if (result.days.length > 0) parts.push(`食事の合計 ${result.days.length}日分(${result.days[0]!.date}〜${result.days.at(-1)!.date})`);
  if (result.exercised.length > 0) parts.push(`筋トレの日 ${result.exercised.length}日(${result.exercised[0]}〜${result.exercised.at(-1)})`);
  if (result.goals.length > 0) parts.push(`目標の変更 ${result.goals.length}回(${result.goals[0]!.date}〜${result.goals.at(-1)!.date})`);
  return parts.join("、");
}
