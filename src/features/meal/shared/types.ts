/** 食事記録の画面とサーバーで共通の型(引き継ぎメモ 13 節) */

/** 食事区分。am_snack(朝食と昼食の間)と pm_snack(昼食と夕食の間)は、人ごとにオンオフできる */
export type SlotId = "breakfast" | "am_snack" | "lunch" | "pm_snack" | "dinner" | "snack";

/** カロリーと PFC(g) */
export interface Nutrients {
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
}

/** 記録する人 */
export interface Person {
  id: number;
  name: string;
  /** ログインしている本人か */
  isSelf: boolean;
  /** ログインする人か(ログインしない人 = 子など。消せるのはログインしない人だけ) */
  hasLogin: boolean;
  snackAm: boolean;
  snackPm: boolean;
}

export type FoodKind = "mext" | "kalori" | "off" | "manual" | "photo" | "menu" | "recipe";
/** kalori の出どころ。estimate は AI 推定 */
export type Provenance = "official" | "brand" | "estimate";

export interface Food extends Nutrients {
  id: number;
  kind: FoodKind;
  name: string;
  brand: string | null;
  /** 栄養値の基準量(例: 100g、1食) */
  baseLabel: string;
  /** 基準量のグラム数(分からなければ null) */
  baseGrams: number | null;
  sourceUrl: string | null;
  provenance: Provenance | null;
}

/** 食べた記録 */
export interface Entry {
  id: number;
  personId: number;
  /** 日本時間の YYYY-MM-DD */
  date: string;
  slot: SlotId;
  /** 食べた時刻 HH:MM(空でもよい) */
  time: string | null;
  foodId: number;
  name: string;
  baseLabel: string;
  /** 記録した時点の、基準量(100%)の栄養値 */
  base: Nutrients;
  /** 食べた量(基準量に対する %) */
  ratio: number;
  note: string | null;
}

/** 記録の詳細(出典を含む) */
export interface EntryDetail extends Entry {
  food: Food | null;
}

export type GoalMode = "free" | "pro";

/** 目標(人ごと) */
export interface Goal extends Nutrients {
  personId: number;
  effectiveFrom: string;
  mode: GoalMode;
  weight: number | null;
  bodyFatTarget: number | null;
  proteinPerKg: number | null;
}

export interface SlotInfo {
  id: SlotId;
  label: string;
}

/** 1日の画面の状態(GET /day) */
export interface DayState {
  /** 今日(日本時間) */
  today: string;
  date: string;
  people: Person[];
  personId: number;
  slots: SlotInfo[];
  goal: Goal | null;
  entries: Entry[];
}

/** 栄養素ごとの達成の状態 */
export type Achievement = "ok" | "under" | "over";
