/** 筋トレ記録の、画面とサーバーでやりとりする形(2026-12-16) */
import type { Phase, PhaseTone, ScatterPoint, StrengthDrop } from "./analysis";

export type RestAlert = "audio" | "shortcut";

export interface TrainingSet {
  id: number;
  date: string;
  exerciseId: string;
  seq: number;
  /** 入れた重さ(kg)。ダンベルは両手の合計、片側の種目は片側、自重は加重。空は未入力(自重なら加重なし) */
  weight: number | null;
  /** 回数(時間の種目は秒数)。空はコピーで重さだけ入った予定 */
  reps: number | null;
  /** 負荷量の計算に使った体重 */
  bodyKg: number | null;
  /** 負荷量(kg)。体重の分からない自重の種目は空 */
  load: number | null;
  restSeconds: number | null;
  doneAt: string | null;
  /** タグ(グリップや足幅など。その日のその種目のセットは同じ)。空はタグなし */
  tag: string | null;
  /** 限界まであと何回できたか(0・1・2、3 は「3回以上」)。空は記録なし(2026-12-17) */
  rir: number | null;
  /** セットの種類(PR #96)。空はふつうのセット。アップとドロップはセット数に数えない */
  kind: SetKind | null;
  /** セットのメモ(PR #96。今のアプリのメモ欄)。空はなし */
  memo: string | null;
}

/** アップ(ウォームアップ)と、ドロップ(直前のセットに付くセット)。PR #96 */
export type SetKind = "up" | "drop";

export const SET_KINDS: readonly SetKind[] = ["up", "drop"];
export const SET_KIND_LABEL: Record<SetKind, string> = { up: "アップ", drop: "ドロップ" };
/** メモの長さの上限(文字) */
export const SET_MEMO_MAX = 100;

/** セット数に数えるセットか(アップとドロップは数えない。PR #96 ユーザー決定) */
export const countsAsSet = (s: { kind: SetKind | null }) => s.kind === null;

/**
 * セットの番号の見出し。ふつうのセットは 1, 2, … と数え、アップは「UP」、ドロップは「↳」(直前のセットに付く)。
 * ドロップは、その前のふつうのセット(かドロップ)の続きとして番号を持たない。
 */
export function setLabels(sets: readonly { kind: SetKind | null }[]): string[] {
  let n = 0;
  return sets.map((s) => (s.kind === "up" ? "UP" : s.kind === "drop" ? "↳" : String(++n)));
}

/** そのセットをドロップにできるか(直前にアップではないセットがあるとき) */
export const canDrop = (sets: readonly { kind: SetKind | null }[], index: number) => index > 0 && sets[index - 1]!.kind !== "up";

export interface WeekLoad {
  /** 週の初め(日曜)の日付 */
  start: string;
  load: number;
}

export interface HomeState {
  today: string;
  /**
   * 「トレーニング追加」で記録する日。ふつうは今日。
   * 0時を過ぎても、前の日の最後のセットから30分以内なら、前の日(日付をまたいだトレーニング。2026-12-17)
   */
  activeDate: string;
  /** 表示している月(YYYY-MM) */
  month: string;
  /** その月の、記録のある日 */
  trainedDates: string[];
  /** 今日までの7日間・表示している月・これまでの負荷量(kg) */
  load7: number;
  loadMonth: number;
  loadTotal: number;
  /** 今週から4週前まで(今週が先頭。PR #93 で 5週前をやめた) */
  weeks: WeekLoad[];
  monthDays: number;
  totalDays: number;
  /** 部位の状況(PR #93): 種目ごとの、今日までで最後にやった日と、今日までの7日間のセット数 */
  lastDates: Record<string, string>;
  weekSets: Record<string, number>;
  /** さぶろーの体重(kg。設定。負荷量の換算に使う) */
  saburoKg: number;
  /** 今の期と大会までの日数 */
  phase: PhaseInfo;
}

/** 今の期(本人の期分けか、体重からの推定)と、大会までの日数(2026-12-17) */
export interface PhaseInfo {
  tone: PhaseTone | null;
  /** 体重から推定した(本人の期分けではない) */
  inferred: boolean;
  /** 本人の期分けの、今の期の始まりと何週目か */
  start: string | null;
  week: number | null;
  /** 今の期の何日目か(始まる日が1日目。PR #93) */
  day: number | null;
  contest: string | null;
  daysToContest: number | null;
  /** 大会名と場所(設定。無ければ null。2026-12-21) */
  contestName: string | null;
  contestPlace: string | null;
}

/** 分析の画面(段階6・7。2026-12-17) */
export interface AnalysisState {
  today: string;
  phases: Phase[];
  phase: PhaseInfo;
  metrics: {
    saburoKg: number;
    monthLoad: number;
    totalLoad: number;
    /** 今月、自己ベスト(推定1RM)を更新した回数 */
    monthPrs: number;
    /** 7日間のセット数が目安の下限に届いた部位の数と、目標のある部位の数 */
    targetsMet: number;
    targets: number;
  };
  points: ScatterPoint[];
  /** 今が減量中なら、その始まり */
  cut: { start: string; inferred: boolean } | null;
  drops: StrengthDrop[];
}

export interface PhotoInfo {
  id: number;
  date: string;
  width: number;
  height: number;
}

export interface DayExercise {
  exerciseId: string;
  sets: TrainingSet[];
}

export interface DayTotals {
  exercises: number;
  sets: number;
  reps: number;
  load: number;
  /** トレーニング時間(分)。時刻の無い過去の記録は、休憩の目安から出す */
  minutes: number;
  /** その日のメッツ(セットが無ければ null) */
  mets: number | null;
}

export interface DayState {
  date: string;
  /** その日より前・後(今日まで)の、記録のあるいちばん近い日(ホームのスワイプで使う) */
  prevDate: string | null;
  nextDate: string | null;
  /** その月の、この日までの記録のある日数(この日を含む。共有の画像の「12月 6回目」) */
  monthCount: number;
  /** 種目ごとの、その日より前の推定1RM のいちばん大きい値(自己ベスト更新の印に使う) */
  bests: Record<string, number>;
  exercises: DayExercise[];
  totals: DayTotals;
  /** 共有の画像の縦横比(使っている本人の設定。2026-12-19) */
  shareAspect: ShareAspect;
}

/**
 * 共有の画像の縦横比(2026-12-19 ユーザー依頼「インスタ用にサイズを調整して。設定でアスペクト比を変えられるように」)。
 * 幅はどれも 1080px(Instagram の推奨)。free は今までどおり、中身に合わせて縦に伸ばす。
 */
export const SHARE_ASPECTS = ["4:5", "1:1", "3:4", "9:16", "free"] as const;
export type ShareAspect = (typeof SHARE_ASPECTS)[number];
export const DEFAULT_SHARE_ASPECT: ShareAspect = "4:5";
export const SHARE_ASPECT_LABEL: Record<ShareAspect, string> = {
  "4:5": "4:5 縦長(フィード)",
  "1:1": "1:1 正方形",
  "3:4": "3:4 縦長(プロフィールの並び)",
  "9:16": "9:16 ストーリーズ",
  free: "縦に伸ばす(全部入れる)",
};
/** 画像の高さ(free は null) */
export const SHARE_ASPECT_HEIGHT: Record<ShareAspect, number | null> = { "4:5": 1350, "1:1": 1080, "3:4": 1440, "9:16": 1920, free: null };

export function parseShareAspect(v: unknown): ShareAspect {
  return (SHARE_ASPECTS as readonly unknown[]).includes(v) ? (v as ShareAspect) : DEFAULT_SHARE_ASPECT;
}

export interface SelectState {
  date: string;
  /** 種目ごとの、この日までで最後にやった日(部位の充電メーター) */
  lastDates: Record<string, string>;
  /** 種目ごとの、この日までの7日間のセット数(部位の充電メーター。0 の種目は入れない) */
  weekSets: Record<string, number>;
}

export interface MaxRecord {
  /** 1回あたりの重さ(自重の種目は 体重 × 係数 + 加重。体重が分からなければ加重だけ) */
  weight: number;
  /** 入れた重さ(自重の種目は加重。空は自重だけ) */
  entered: number | null;
  reps: number;
  date: string;
  oneRm: number;
}

export interface ExerciseState {
  date: string;
  exerciseId: string;
  sets: TrainingSet[];
  /** その日のタグ(セットが無ければ、画面で選んだタグ)。あれば、前回・自己ベスト・推移は同じタグの記録だけ */
  tag: string | null;
  /** この種目で使ったタグ(新しく使った順) */
  tags: string[];
  /** 前回(この日より前で、いちばん新しい日)の記録 */
  last: { date: string; sets: TrainingSet[] } | null;
  max: { weight: MaxRecord | null; reps: MaxRecord | null; oneRm: MaxRecord | null };
  /** この日より前の推定1RM のいちばん大きい値(今日の勝ち条件に使う) */
  prevBest: number | null;
  /** 推定1RM の推移(この日までの日ごとの最大。古い順) */
  trend: { date: string; oneRm: number }[];
  /** この日の負荷量の計算に使う体重(分からなければ空) */
  bodyKg: number | null;
  restAlert: RestAlert;
  /** 休憩の秒数のボタン(設定。左から) */
  timerButtons: number[];
  /** 種目ごとの共通のメモ(PR #98。日をまたいで同じ。空はなし) */
  note: string | null;
}

/** 種目の共通のメモの長さの上限(文字) */
export const EXERCISE_NOTE_MAX = 200;

/** 取り込む1日分(shared/import.ts のファイルの形) */
export interface ImportDay {
  date: string;
  exercises: { exerciseId: string; sets: [weight: number | null, reps: number][] }[];
}

export interface ImportResult {
  days: number;
  sets: number;
  /** 手で入れた記録がすでにあるので、取り込まなかった日 */
  skipped: string[];
  /** reset のとき、前に取り込んだ分を消した日数 */
  cleared?: number;
}

/** 部位ごとのカレンダー(GET /history?month=YYYY-MM) */
export interface HistoryState {
  today: string;
  month: string;
  /** その月の、記録のある日と、その日の種目(部位は画面で、本人の種目の一覧から出す) */
  days: { date: string; exerciseIds: string[] }[];
  /** 週のセット数のグラフ(段階4): 表示している月の終わり(今月なら今日)までの12週。週は日曜から。古い順。種目ごとのセット数 */
  weeks: { start: string; sets: Record<string, number> }[];
  /** グラフの最後の日(この日を含む週が途中なら、薄く描く) */
  weeksEnd: string;
}
