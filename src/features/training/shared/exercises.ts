/**
 * 筋トレ記録の部位と種目の一覧(2026-12-15。筋トレ記録のメモのタブ「種目の一覧(下書き)」。Claude の下書きで、ユーザーの確認待ち)。
 * - 数字はすべて初期値で、設定で変えられるようにする(筋トレ記録のメモの要件)。
 * - 種目の ID は記録に残るので、一度使い始めたら変えない(名前は変えてよい)。
 */

/** 部位。target があるものは、週のセット数の目標と「そろそろ」の通知の対象 */
export type BodyPartId =
  | "chest"
  | "shoulder_side"
  | "shoulder_rear"
  | "back"
  | "biceps"
  | "triceps"
  | "abs"
  | "legs"
  | "shoulder_front"
  | "traps"
  | "lower_back"
  | "forearm";

export interface BodyPart {
  id: BodyPartId;
  label: string;
  /** 間隔の目安(日)と週のセット数の目標。無い部位は、日数とセット数を出すだけで、遅れの通知はしない */
  target?: { intervalDays: number; weeklySets: readonly [number, number] };
}

/**
 * 部位と、フィジーク向けの初期値(筋トレ記録のメモの表。ユーザー採用 2026-12-15)。
 * 腕は二頭と三頭に分けた(ユーザー決定 2026-12-15)。
 * 種目は1つの部位だけに数え、補助の部位は持たない(ユーザー決定 2026-12-15)。
 * 二頭・三頭の目標は、元の「腕 4日・週8〜12」をそれぞれに当てた(Claude の判断。補助を数えないので、下書きの 6〜10 から戻した)。
 */
export const BODY_PARTS: readonly BodyPart[] = [
  { id: "shoulder_side", label: "肩(横)", target: { intervalDays: 3, weeklySets: [12, 16] } },
  { id: "back", label: "背中(広背筋)", target: { intervalDays: 3, weeklySets: [12, 16] } },
  { id: "shoulder_rear", label: "肩(後ろ)", target: { intervalDays: 3, weeklySets: [8, 12] } },
  { id: "chest", label: "胸", target: { intervalDays: 4, weeklySets: [10, 14] } },
  { id: "biceps", label: "二頭", target: { intervalDays: 4, weeklySets: [8, 12] } },
  { id: "triceps", label: "三頭", target: { intervalDays: 4, weeklySets: [8, 12] } },
  { id: "abs", label: "腹", target: { intervalDays: 4, weeklySets: [6, 10] } },
  { id: "legs", label: "脚", target: { intervalDays: 7, weeklySets: [6, 10] } },
  { id: "shoulder_front", label: "肩(前)" },
  { id: "traps", label: "僧帽筋" },
  { id: "lower_back", label: "腰" },
  { id: "forearm", label: "前腕" },
];

/**
 * 記録の仕方(負荷量の計算が変わる)。
 * - weight: バーベル・マシンの重さ。重さ × 回数
 * - dumbbell: 両手の合計の重さ(片手 20kg ずつなら 40)。重さ × 回数(今のアプリと同じ入れ方。ユーザー決定 2026-12-15)
 * - unilateral: 片側の重さと片側の回数。左右で1セット(右10回・左10回なら 10)。重さ × 回数 × 2(入れ方は今のアプリと同じ。ユーザー決定 2026-12-15)
 * - bodyweight: 加重(無ければ 0)。(体重 × 係数 + 加重)× 回数
 * - bodyweight_unilateral: 片側ずつの自重(加重はダンベルなどの合計)。(体重 × 係数 + 加重)× 回数 × 2
 * - time: 秒数。負荷量と推定1RMには入れない。セット数には数える
 */
export type RecordMethod = "weight" | "dumbbell" | "unilateral" | "bodyweight" | "bodyweight_unilateral" | "time";

export const RECORD_METHODS: Readonly<Record<RecordMethod, { label: string; weightLabel: string | null; amountLabel: string }>> = {
  weight: { label: "重さ", weightLabel: "重さ", amountLabel: "回数" },
  dumbbell: { label: "ダンベル", weightLabel: "両手の合計", amountLabel: "回数" },
  unilateral: { label: "片側", weightLabel: "片側の重さ", amountLabel: "片側の回数" },
  bodyweight: { label: "自重", weightLabel: "加重", amountLabel: "回数" },
  bodyweight_unilateral: { label: "自重・片側", weightLabel: "加重", amountLabel: "片側の回数" },
  time: { label: "時間", weightLabel: null, amountLabel: "秒数" },
};

export interface Exercise {
  /** 記録に残る ID(変えない) */
  id: string;
  name: string;
  /** 数える部位(1つだけ) */
  part: BodyPartId;
  method: RecordMethod;
  /** 体重の係数(自重の種目だけ) */
  bodyFactor?: number;
  /** 回数(時間の種目は秒数)の目安の範囲。上の値に届いたら重さを上げる */
  reps: readonly [number, number];
  /** 休憩の初期値(秒)。タイマーのボタン(60・90・120・240)のどれか */
  restSeconds: number;
}

type Row = [id: string, name: string, part: BodyPartId, method: RecordMethod, factor: number | null, reps: [number, number], rest: number];

// 下書きの表と同じ順(部位ごと)。係数の根拠は、メモのタブ「種目の一覧(下書き)」の「数字の根拠」
const ROWS: Row[] = [
  ["bench_press", "ベンチプレス", "chest", "weight", null, [6, 10], 120],
  ["incline_bench_press", "インクラインベンチプレス", "chest", "weight", null, [6, 10], 120],
  ["dumbbell_press", "ダンベルプレス", "chest", "dumbbell", null, [8, 12], 120],
  ["incline_dumbbell_press", "インクラインダンベルプレス", "chest", "dumbbell", null, [8, 12], 120],
  ["chest_press_machine", "チェストプレス(マシン)", "chest", "weight", null, [8, 12], 120],
  ["smith_incline_press", "スミスマシンのインクラインプレス", "chest", "weight", null, [8, 12], 120],
  ["dips", "ディップス", "chest", "bodyweight", 0.95, [6, 10], 120],
  ["push_up", "腕立て伏せ", "chest", "bodyweight", 0.65, [10, 20], 60],
  ["dumbbell_fly", "ダンベルフライ", "chest", "dumbbell", null, [10, 15], 60],
  ["incline_dumbbell_fly", "インクラインダンベルフライ", "chest", "dumbbell", null, [10, 15], 60],
  ["cable_fly", "ケーブルフライ", "chest", "weight", null, [10, 15], 60],
  ["pec_fly_machine", "ペックフライ(マシン)", "chest", "weight", null, [10, 15], 60],
  ["barbell_shoulder_press", "ショルダープレス(バーベル)", "shoulder_front", "weight", null, [6, 10], 120],
  ["dumbbell_shoulder_press", "ショルダープレス(ダンベル)", "shoulder_front", "dumbbell", null, [8, 12], 120],
  ["machine_shoulder_press", "ショルダープレス(マシン)", "shoulder_front", "weight", null, [8, 12], 120],
  ["smith_shoulder_press", "スミスマシンのショルダープレス", "shoulder_front", "weight", null, [8, 12], 120],
  ["dumbbell_lateral_raise", "サイドレイズ(ダンベル)", "shoulder_side", "dumbbell", null, [10, 15], 60],
  ["cable_lateral_raise", "サイドレイズ(ケーブル)", "shoulder_side", "unilateral", null, [10, 15], 60],
  ["machine_lateral_raise", "サイドレイズ(マシン)", "shoulder_side", "weight", null, [10, 15], 60],
  ["upright_row", "アップライトロウ", "shoulder_side", "weight", null, [10, 15], 90],
  ["front_raise", "フロントレイズ", "shoulder_front", "dumbbell", null, [10, 15], 60],
  ["dumbbell_rear_raise", "リアレイズ(ダンベル)", "shoulder_rear", "dumbbell", null, [10, 15], 60],
  ["rear_delt_fly_machine", "リアデルトフライ(マシン)", "shoulder_rear", "weight", null, [10, 15], 60],
  ["face_pull", "フェイスプル", "shoulder_rear", "weight", null, [10, 15], 60],
  ["pull_up", "懸垂", "back", "bodyweight", 0.95, [6, 10], 120],
  ["inverted_row", "斜め懸垂", "back", "bodyweight", 0.6, [8, 12], 120],
  ["lat_pulldown", "ラットプルダウン", "back", "weight", null, [8, 12], 120],
  ["bent_over_row", "ベントオーバーロウ", "back", "weight", null, [8, 12], 120],
  ["one_hand_row", "ワンハンドロウ", "back", "unilateral", null, [8, 12], 120],
  ["seated_cable_row", "シーテッドロウ(ケーブル)", "back", "weight", null, [8, 12], 120],
  ["t_bar_row", "Tバーロウ", "back", "weight", null, [8, 12], 120],
  ["machine_row", "シーテッドロウ(マシン)", "back", "weight", null, [8, 12], 120],
  ["straight_arm_pulldown", "ストレートアームプルダウン", "back", "weight", null, [10, 15], 60],
  ["shrug", "シュラッグ", "traps", "weight", null, [10, 15], 60],
  ["back_extension", "バックエクステンション", "lower_back", "bodyweight", 0.6, [10, 15], 60],
  ["deadlift", "デッドリフト", "legs", "weight", null, [6, 10], 240],
  ["barbell_curl", "バーベルカール", "biceps", "weight", null, [10, 15], 90],
  ["dumbbell_curl", "ダンベルカール", "biceps", "dumbbell", null, [10, 15], 60],
  ["incline_dumbbell_curl", "インクラインダンベルカール", "biceps", "dumbbell", null, [10, 15], 60],
  ["hammer_curl", "ハンマーカール", "biceps", "dumbbell", null, [10, 15], 60],
  ["preacher_curl", "プリーチャーカール", "biceps", "weight", null, [10, 15], 60],
  ["one_hand_preacher_curl", "ワンハンドプリーチャーカール", "biceps", "unilateral", null, [10, 15], 60],
  ["cable_curl", "ケーブルカール", "biceps", "weight", null, [10, 15], 60],
  ["close_grip_bench_press", "ナローベンチプレス", "triceps", "weight", null, [6, 10], 120],
  ["lying_triceps_extension", "ライイングトライセプスエクステンション", "triceps", "weight", null, [10, 15], 90],
  ["triceps_pushdown", "トライセプスプッシュダウン", "triceps", "weight", null, [10, 15], 60],
  ["overhead_triceps_extension", "オーバーヘッドエクステンション", "triceps", "weight", null, [10, 15], 60],
  ["kickback", "キックバック", "triceps", "unilateral", null, [10, 15], 60],
  ["wrist_curl", "リストカール", "forearm", "weight", null, [10, 15], 60],
  ["crunch", "クランチ", "abs", "bodyweight", 0.3, [10, 15], 60],
  ["cable_crunch", "ケーブルクランチ", "abs", "weight", null, [10, 15], 60],
  ["hanging_leg_raise", "ハンギングレッグレイズ", "abs", "bodyweight", 0.4, [10, 15], 60],
  ["ab_roller", "アブローラー", "abs", "bodyweight", 0.65, [10, 15], 60],
  ["plank", "プランク", "abs", "time", null, [30, 60], 60],
  ["barbell_squat", "スクワット(バーベル)", "legs", "weight", null, [6, 10], 240],
  ["smith_squat", "スミスマシンスクワット", "legs", "weight", null, [8, 12], 120],
  ["hack_squat", "ハックスクワット", "legs", "weight", null, [8, 12], 120],
  ["leg_press", "レッグプレス", "legs", "weight", null, [8, 12], 120],
  ["bulgarian_split_squat", "ブルガリアンスクワット", "legs", "bodyweight_unilateral", 0.89, [8, 12], 120],
  ["lunge", "ランジ", "legs", "bodyweight_unilateral", 0.89, [8, 12], 120],
  ["romanian_deadlift", "ルーマニアンデッドリフト", "legs", "weight", null, [8, 12], 120],
  ["hip_thrust", "ヒップスラスト", "legs", "weight", null, [8, 12], 120],
  ["leg_extension", "レッグエクステンション", "legs", "weight", null, [10, 15], 60],
  ["leg_curl", "レッグカール", "legs", "weight", null, [10, 15], 60],
  ["calf_raise", "カーフレイズ", "legs", "weight", null, [10, 15], 60],
];

export const EXERCISES: readonly Exercise[] = ROWS.map(([id, name, part, method, factor, reps, rest]) => ({
  id,
  name,
  part,
  method,
  ...(factor !== null ? { bodyFactor: factor } : {}),
  reps,
  restSeconds: rest,
}));

export function findExercise(id: string): Exercise | undefined {
  return EXERCISES.find((e) => e.id === id);
}

export function bodyPart(id: BodyPartId): BodyPart {
  return BODY_PARTS.find((p) => p.id === id)!;
}

/** 休憩のタイマーのボタンの初期値(秒)。筋トレ記録のメモの要件 */
export const DEFAULT_TIMER_BUTTONS = [60, 90, 120, 240] as const;

/**
 * 記録の画面に標準で出す種目の初期値(部位ごとに最大10。設定で変えられる)。
 * 今のアプリ(筋トレMEMO)の種目の選択の画面で、ユーザーが出している種目(2026-12-15・16 のスクリーンショット)。
 * 種類のはっきりしない種目(ショルダープレス、トライセプスエクステンション、アームカール、ケーブル)は、ユーザーの返事を待って足す。
 */
export const DEFAULT_SHOWN: Readonly<Partial<Record<BodyPartId, readonly string[]>>> = {
  chest: ["bench_press", "pec_fly_machine", "chest_press_machine"],
  back: ["pull_up", "lat_pulldown", "machine_row"],
  legs: ["barbell_squat", "leg_extension", "leg_curl"],
  shoulder_side: ["cable_lateral_raise", "dumbbell_lateral_raise"],
  shoulder_rear: ["rear_delt_fly_machine", "dumbbell_rear_raise"],
  shoulder_front: ["machine_shoulder_press", "smith_shoulder_press"],
  biceps: ["one_hand_preacher_curl", "preacher_curl"],
};

/** 標準で出す種目の、部位ごとの上限(筋トレ記録のメモの要件) */
export const SHOWN_MAX_PER_PART = 10;
