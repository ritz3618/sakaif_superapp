/**
 * 筋トレ記録の部位と種目の一覧。
 * - 2026-12-15: Claude の下書き(筋トレ記録のメモのタブ「種目の一覧(下書き)」)。
 * - 2026-12-16: 部位を2階層にした(ユーザー決定)。上の階層は 胸・背中・脚・肩・腕・腹筋 の6つ。
 *   上の部位ごとに、部位全体に効く種目を入れる項目(下の部位の ID = 上の部位の ID)を持つ。名前は画面に出さない(ユーザー決定)。
 *   種目の部位の初期値は、いちばん効く下の部位(ユーザー決定。どれにするかは Claude の判断)。本人が変えられる。
 * - 数字はすべて初期値で、設定で変えられるようにする(筋トレ記録のメモの要件)。
 * - 種目の ID は記録に残るので、一度使い始めたら変えない(名前は変えてよい)。
 */

/** 上の部位(この順に出す。今のアプリの部位のタブと同じ順) */
export type MajorPartId = "chest" | "back" | "legs" | "shoulders" | "arms" | "abs";

export const MAJOR_PARTS: readonly { id: MajorPartId; label: string }[] = [
  { id: "chest", label: "胸" },
  { id: "back", label: "背中" },
  { id: "legs", label: "脚" },
  { id: "shoulders", label: "肩" },
  { id: "arms", label: "腕" },
  { id: "abs", label: "腹筋" },
];

export interface SubPart {
  /** 部位のキー。決まっている下の部位は ID、本人が足した下の部位は「c:<上の部位>:<名前>」 */
  id: string;
  major: MajorPartId;
  /** 名前。部位全体の項目は空(画面に出さない) */
  label: string;
}

/** 決まっている下の部位(この順に出す)。部位全体の項目は、ID が上の部位と同じ */
export const SUB_PARTS: readonly SubPart[] = [
  { id: "chest", major: "chest", label: "" },
  { id: "chest_upper", major: "chest", label: "上部" },
  { id: "chest_middle", major: "chest", label: "中部" },
  { id: "chest_lower", major: "chest", label: "下部" },
  { id: "back", major: "back", label: "" },
  { id: "back_lats", major: "back", label: "広背筋" },
  { id: "back_traps", major: "back", label: "僧帽筋" },
  { id: "back_lower", major: "back", label: "腰" },
  { id: "legs", major: "legs", label: "" },
  { id: "legs_quads", major: "legs", label: "前もも" },
  { id: "legs_hamstrings", major: "legs", label: "もも裏" },
  { id: "legs_glutes", major: "legs", label: "お尻" },
  { id: "legs_calves", major: "legs", label: "ふくらはぎ" },
  { id: "shoulders", major: "shoulders", label: "" },
  { id: "shoulder_front", major: "shoulders", label: "前" },
  { id: "shoulder_side", major: "shoulders", label: "横" },
  { id: "shoulder_rear", major: "shoulders", label: "後ろ" },
  { id: "arms", major: "arms", label: "" },
  { id: "biceps", major: "arms", label: "二頭" },
  { id: "triceps", major: "arms", label: "三頭" },
  { id: "forearm", major: "arms", label: "前腕" },
  { id: "abs", major: "abs", label: "" },
  { id: "abs_rectus", major: "abs", label: "腹直筋" },
  { id: "abs_obliques", major: "abs", label: "腹斜筋" },
];

const MAJOR_IDS = new Set<string>(MAJOR_PARTS.map((p) => p.id));
export const isMajorPart = (id: string): id is MajorPartId => MAJOR_IDS.has(id);

/** 本人が足す下の部位の名前の長さの上限 */
export const CUSTOM_PART_LABEL_MAX = 20;
/** 本人が足す種目の名前の長さの上限 */
export const CUSTOM_NAME_MAX = 40;

/** 本人が足した下の部位のキー */
export const customPartKey = (major: MajorPartId, label: string) => `c:${major}:${label}`;

/**
 * 部位のキーを読む。決まっている下の部位か、正しい形の「c:<上の部位>:<名前>」なら、その部位。それ以外は null。
 * 本人が入れた名前が、決まっている下の部位の名前と同じなら、決まっている部位にする。
 */
export function parsePartKey(key: string): SubPart | null {
  const fixed = SUB_PARTS.find((p) => p.id === key);
  if (fixed) return fixed;
  const m = /^c:([a-z]+):(.+)$/s.exec(key);
  if (!m || !isMajorPart(m[1]!)) return null;
  const label = m[2]!;
  if (label.trim() !== label || label.length > CUSTOM_PART_LABEL_MAX || /[\u0000-\u001f\u007f]/.test(label)) return null;
  const major = m[1] as MajorPartId;
  return SUB_PARTS.find((p) => p.major === major && p.label === label) ?? { id: customPartKey(major, label), major, label };
}

export function majorLabel(id: MajorPartId): string {
  return MAJOR_PARTS.find((p) => p.id === id)!.label;
}

/** 「肩・横」のような部位の名前。部位全体の項目は上の部位の名前だけ */
export function partLabel(key: string): string {
  const p = parsePartKey(key);
  if (!p) return "";
  return p.label ? `${majorLabel(p.major)}・${p.label}` : majorLabel(p.major);
}

/** 目標を付けられる部位のキー: 上の部位全体(ID = 上の部位)か、決まっている下の部位 */
export type TargetKey = string;

/** 1つの部位の目標: 出すか、間隔の目安(日)、7日間のセット数の幅 */
export interface TargetValue {
  on: boolean;
  intervalDays: number;
  weeklySets: readonly [number, number];
}

/**
 * 部位の目標の設定(人ごと)。上の部位ごとに「全体」と決まっている下の部位のそれぞれを、出すか選ぶ(PR #94。ユーザー依頼)。
 * 全体は、その上の部位のすべての種目を数える。下の部位は、その下の部位の種目だけ。両方出してもよい。
 */
export interface TargetPrefs {
  values: Readonly<Record<TargetKey, TargetValue>>;
}

/**
 * 本人が変えたところだけ(保存する形)。
 * split は PR #93 の形(上の部位ごとに、全体で1つか下の部位ごとか)。読むときに、出すかどうか(on)に置き換える。
 */
export interface TargetOverrides {
  split?: Partial<Record<MajorPartId, boolean>>;
  values?: Record<TargetKey, TargetValue>;
}

export const TARGET_INTERVAL_RANGE: readonly [number, number] = [1, 30];
export const TARGET_SETS_RANGE: readonly [number, number] = [0, 60];

const tv = (on: boolean, intervalDays: number, lo: number, hi: number): TargetValue => ({ on, intervalDays, weeklySets: [lo, hi] });

/**
 * 部位の目標の初期値(2026-12-17 PR #93 で設定から変えられるようにした。ユーザー決定「初期値は今の値」)。
 * 出している目標は、メモの表(ユーザー採用 2026-12-15)と PR #93 までの値のまま:
 * 胸 4日 10〜14、背中(広背筋)3日 12〜16、脚 7日 6〜10、肩(横)3日 12〜16、肩(後ろ)3日 8〜12、二頭・三頭 4日 8〜12、腹筋 4日 6〜10。
 * 出していない部位の値は Claude の判断の一般的な目安。
 */
export const DEFAULT_TARGETS: TargetPrefs = {
  values: {
    chest: tv(true, 4, 10, 14),
    chest_upper: tv(false, 4, 6, 10),
    chest_middle: tv(false, 4, 6, 10),
    chest_lower: tv(false, 4, 4, 8),
    back: tv(false, 3, 12, 16),
    back_lats: tv(true, 3, 12, 16),
    back_traps: tv(false, 4, 4, 8),
    back_lower: tv(false, 7, 3, 6),
    legs: tv(true, 7, 6, 10),
    legs_quads: tv(false, 7, 6, 10),
    legs_hamstrings: tv(false, 7, 4, 8),
    legs_glutes: tv(false, 7, 4, 8),
    legs_calves: tv(false, 7, 4, 8),
    shoulders: tv(false, 3, 16, 24),
    shoulder_front: tv(false, 4, 0, 6),
    shoulder_side: tv(true, 3, 12, 16),
    shoulder_rear: tv(true, 3, 8, 12),
    arms: tv(false, 4, 8, 12),
    biceps: tv(true, 4, 8, 12),
    triceps: tv(true, 4, 8, 12),
    forearm: tv(false, 4, 4, 8),
    abs: tv(true, 4, 6, 10),
    abs_rectus: tv(false, 4, 6, 10),
    abs_obliques: tv(false, 4, 4, 8),
  },
};

/** 上の部位の、目標を付けられるキー(全体、決まっている下の部位の順) */
export function targetKeysOf(major: MajorPartId): TargetKey[] {
  return [major, ...SUB_PARTS.filter((p) => p.major === major && p.label !== "").map((p) => p.id)];
}

const isInt = (v: unknown, [lo, hi]: readonly [number, number]): v is number => typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi;

/** 1つの目標の値として正しいか(下限 ≦ 上限) */
export function parseTargetValue(v: unknown): TargetValue | null {
  if (typeof v !== "object" || v === null) return null;
  const o = v as Record<string, unknown>;
  const ws = o.weeklySets;
  if (typeof o.on !== "boolean" || !isInt(o.intervalDays, TARGET_INTERVAL_RANGE) || !Array.isArray(ws) || ws.length !== 2) return null;
  const [lo, hi] = ws as unknown[];
  if (!isInt(lo, TARGET_SETS_RANGE) || !isInt(hi, TARGET_SETS_RANGE) || lo > hi) return null;
  return { on: o.on, intervalDays: o.intervalDays, weeklySets: [lo, hi] };
}

/** 保存する形として正しいか。知らないキーや誤った値があれば null */
export function parseTargetOverrides(v: unknown): TargetOverrides | null {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const out: TargetOverrides = {};
  if (o.split !== undefined) {
    if (typeof o.split !== "object" || o.split === null) return null;
    const split: Partial<Record<MajorPartId, boolean>> = {};
    for (const [k, b] of Object.entries(o.split)) {
      if (!isMajorPart(k) || typeof b !== "boolean") return null;
      split[k] = b;
    }
    out.split = split;
  }
  if (o.values !== undefined) {
    if (typeof o.values !== "object" || o.values === null) return null;
    const values: Record<TargetKey, TargetValue> = {};
    for (const [k, raw] of Object.entries(o.values)) {
      const val = parseTargetValue(raw);
      if (!(k in DEFAULT_TARGETS.values) || !val) return null;
      values[k] = val;
    }
    out.values = values;
  }
  return out;
}

/** PR #93 の分け方と、出すかの初期値(split を読み替えるときだけ使う) */
const LEGACY_SPLIT: Readonly<Record<MajorPartId, boolean>> = { chest: false, back: true, legs: false, shoulders: true, arms: true, abs: false };
const LEGACY_OFF = new Set(["back_traps", "back_lower", "legs_calves", "shoulder_front", "forearm", "abs_obliques"]);

/**
 * 初期値に、本人が変えたところを重ねる。
 * PR #93 の形(split)で保存したものは、分けた部位は全体を出さず、分けていない部位は下の部位を出さない、に置き換える。
 */
export function mergeTargets(o: TargetOverrides | undefined): TargetPrefs {
  const values: Record<TargetKey, TargetValue> = { ...DEFAULT_TARGETS.values, ...(o?.values ?? {}) };
  if (o?.split) {
    for (const m of MAJOR_PARTS) {
      const split = o.split[m.id] ?? LEGACY_SPLIT[m.id];
      for (const key of targetKeysOf(m.id)) {
        // 分けた部位は下の部位だけ、分けていない部位は全体だけ。出すかは、保存した値か PR #93 の初期値
        const shown = split !== (key === m.id) && (o.values?.[key]?.on ?? !LEGACY_OFF.has(key));
        values[key] = { ...values[key]!, on: shown };
      }
    }
  }
  return { values };
}

/**
 * 記録の仕方(負荷量の計算が変わる)。
 * - weight: バーベル・マシンの重さ。重さ × 回数
 * - dumbbell: 両手の合計の重さ(片手 20kg ずつなら 40)。重さ × 回数(今のアプリと同じ入れ方。ユーザー決定 2026-12-15)
 * - unilateral: 片側の重さと片側の回数。左右で1セット(右10回・左10回なら 10)。重さ × 回数(今のアプリと同じ。2倍しない。ユーザー決定 2026-12-16)
 * - bodyweight: 加重(無ければ 0)。(体重 × 係数 + 加重)× 回数
 * - bodyweight_unilateral: 片側ずつの自重(加重はダンベルなどの合計)。(体重 × 係数 + 加重)× 回数(片側の種目と同じく2倍しない)
 * - time: 秒数。負荷量と推定1RMには入れない。セット数には数える
 */
export type RecordMethod = "weight" | "dumbbell" | "unilateral" | "bodyweight" | "bodyweight_unilateral" | "time";

export const RECORD_METHODS: Readonly<Record<RecordMethod, { label: string; weightLabel: string | null; amountLabel: string; description: string }>> = {
  weight: { label: "重さ", weightLabel: "重さ", amountLabel: "回数", description: "バーベル・マシン。重さと回数" },
  dumbbell: { label: "ダンベル", weightLabel: "両手の合計", amountLabel: "回数", description: "両手の合計の重さ(片手 20kg ずつなら 40)" },
  unilateral: { label: "片側", weightLabel: "片側の重さ", amountLabel: "片側の回数", description: "片側ずつ。片側の重さと片側の回数" },
  bodyweight: { label: "自重", weightLabel: "加重", amountLabel: "回数", description: "体重を使う。加重があれば入れる" },
  bodyweight_unilateral: { label: "自重・片側", weightLabel: "加重", amountLabel: "片側の回数", description: "体重を使い、片側ずつ" },
  time: { label: "時間", weightLabel: null, amountLabel: "秒数", description: "プランクなど。秒数だけ" },
};

export const isRecordMethod = (v: unknown): v is RecordMethod => typeof v === "string" && v in RECORD_METHODS;

export interface Exercise {
  /** 記録に残る ID(変えない)。本人が足した種目は「u_<番号>」 */
  id: string;
  name: string;
  /** 数える部位(下の部位のキー。1つだけ) */
  part: string;
  method: RecordMethod;
  /** 体重の係数(自重の種目だけ) */
  bodyFactor?: number;
  /** 回数(時間の種目は秒数)の目安の範囲。上の値に届いたら重さを上げる */
  reps: readonly [number, number];
  /** 休憩の初期値(秒)。タイマーのボタン(60・90・120・240)のどれか */
  restSeconds: number;
  /** 本人が足した種目 */
  custom?: boolean;
}

type Row = [id: string, name: string, part: string, method: RecordMethod, factor: number | null, reps: [number, number], rest: number];

// 部位ごとの順。係数の根拠は、メモのタブ「種目の一覧(下書き)」の「数字の根拠」
const ROWS: Row[] = [
  ["bench_press", "ベンチプレス", "chest_middle", "weight", null, [6, 10], 120],
  ["incline_bench_press", "インクラインベンチプレス", "chest_upper", "weight", null, [6, 10], 120],
  ["dumbbell_press", "ダンベルプレス", "chest_middle", "dumbbell", null, [8, 12], 120],
  ["incline_dumbbell_press", "インクラインダンベルプレス", "chest_upper", "dumbbell", null, [8, 12], 120],
  ["chest_press_machine", "チェストプレス(マシン)", "chest_middle", "weight", null, [8, 12], 120],
  ["smith_incline_press", "スミスマシンのインクラインプレス", "chest_upper", "weight", null, [8, 12], 120],
  ["dips", "ディップス", "chest_lower", "bodyweight", 0.95, [6, 10], 120],
  ["push_up", "腕立て伏せ", "chest_middle", "bodyweight", 0.65, [10, 20], 60],
  ["decline_bench_press", "デクラインベンチプレス", "chest_lower", "weight", null, [6, 10], 120],
  ["dumbbell_fly", "ダンベルフライ", "chest_middle", "dumbbell", null, [10, 15], 60],
  ["incline_dumbbell_fly", "インクラインダンベルフライ", "chest_upper", "dumbbell", null, [10, 15], 60],
  ["cable_fly", "ケーブルフライ", "chest_middle", "weight", null, [10, 15], 60],
  ["pec_fly_machine", "ペックフライ(マシン)", "chest_middle", "weight", null, [10, 15], 60],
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
  ["pull_up", "懸垂", "back_lats", "bodyweight", 0.95, [6, 10], 120],
  ["inverted_row", "斜め懸垂", "back", "bodyweight", 0.6, [8, 12], 120],
  ["lat_pulldown", "ラットプルダウン", "back_lats", "weight", null, [8, 12], 120],
  ["bent_over_row", "ベントオーバーロウ", "back", "weight", null, [8, 12], 120],
  ["one_hand_row", "ワンハンドロウ", "back_lats", "unilateral", null, [8, 12], 120],
  ["seated_cable_row", "シーテッドロウ(ケーブル)", "back", "weight", null, [8, 12], 120],
  ["t_bar_row", "Tバーロウ", "back", "weight", null, [8, 12], 120],
  ["machine_row", "シーテッドロウ(マシン)", "back", "weight", null, [8, 12], 120],
  ["straight_arm_pulldown", "ストレートアームプルダウン", "back_lats", "weight", null, [10, 15], 60],
  ["shrug", "シュラッグ", "back_traps", "weight", null, [10, 15], 60],
  ["back_extension", "バックエクステンション", "back_lower", "bodyweight", 0.6, [10, 15], 60],
  ["deadlift", "デッドリフト", "back_lower", "weight", null, [6, 10], 240],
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
  ["crunch", "クランチ", "abs_rectus", "bodyweight", 0.3, [10, 15], 60],
  ["cable_crunch", "ケーブルクランチ", "abs_rectus", "weight", null, [10, 15], 60],
  ["hanging_leg_raise", "ハンギングレッグレイズ", "abs_rectus", "bodyweight", 0.4, [10, 15], 60],
  ["ab_roller", "アブローラー", "abs_rectus", "bodyweight", 0.65, [10, 15], 60],
  ["dumbbell_side_bend", "サイドベンド(ダンベル)", "abs_obliques", "dumbbell", null, [10, 15], 60],
  ["plank", "プランク", "abs", "time", null, [30, 60], 60],
  ["barbell_squat", "スクワット(バーベル)", "legs_quads", "weight", null, [6, 10], 240],
  ["smith_squat", "スミスマシンスクワット", "legs_quads", "weight", null, [8, 12], 120],
  ["hack_squat", "ハックスクワット", "legs_quads", "weight", null, [8, 12], 120],
  ["leg_press", "レッグプレス", "legs_quads", "weight", null, [8, 12], 120],
  ["bulgarian_split_squat", "ブルガリアンスクワット", "legs_glutes", "bodyweight_unilateral", 0.89, [8, 12], 120],
  ["lunge", "ランジ", "legs_glutes", "bodyweight_unilateral", 0.89, [8, 12], 120],
  ["romanian_deadlift", "ルーマニアンデッドリフト", "legs_hamstrings", "weight", null, [8, 12], 120],
  ["hip_thrust", "ヒップスラスト", "legs_glutes", "weight", null, [8, 12], 120],
  ["leg_extension", "レッグエクステンション", "legs_quads", "weight", null, [10, 15], 60],
  ["leg_curl", "レッグカール", "legs_hamstrings", "weight", null, [10, 15], 60],
  ["calf_raise", "カーフレイズ", "legs_calves", "weight", null, [10, 15], 60],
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

/** 決まっている種目(本人の分類の変更は入らない。本人の分の一覧は catalog.ts) */
export function findBuiltinExercise(id: string): Exercise | undefined {
  return EXERCISES.find((e) => e.id === id);
}

/** 休憩のタイマーのボタンの初期値(秒)。筋トレ記録のメモの要件 */
export const DEFAULT_TIMER_BUTTONS = [60, 90, 120, 240] as const;

/**
 * 記録の画面に標準で出す種目の初期値(この順。上の部位ごとに最大10。設定で変えられるようにする)。
 * 今のアプリ(筋トレMEMO)の種目の選択の画面で、ユーザーが出している種目(2026-12-15・16 のスクリーンショットと、ユーザーの返事)。
 * どの上の部位に出すかは、その種目の部位(本人が変えたら、変えた先)で決まる。本人が足した種目は、すべて出す。
 */
export const DEFAULT_SHOWN: readonly string[] = [
  "bench_press",
  "pec_fly_machine",
  "chest_press_machine",
  "pull_up",
  "lat_pulldown",
  "machine_row",
  "barbell_squat",
  "leg_extension",
  "leg_curl",
  "cable_lateral_raise",
  "dumbbell_lateral_raise",
  "rear_delt_fly_machine",
  "dumbbell_rear_raise",
  "machine_shoulder_press",
  "smith_shoulder_press",
  "dumbbell_shoulder_press",
  "one_hand_preacher_curl",
  "preacher_curl",
  "dumbbell_curl",
  "cable_curl",
  "lying_triceps_extension",
  "crunch",
];

/** 標準で出す種目の、上の部位ごとの上限(筋トレ記録のメモの要件) */
export const SHOWN_MAX_PER_PART = 10;

/** 本人が足した種目の、回数と休憩の初期値(Claude の判断) */
export const CUSTOM_DEFAULTS = { reps: [8, 12] as const, restSeconds: 90 };
