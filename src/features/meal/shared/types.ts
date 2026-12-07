/** 食事記録の画面とサーバーで共通の型(引き継ぎメモ 13 節) */
import type { GoalTemplateId } from "./goal";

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
/**
 * kalori の出どころ。official はチェーンの公表値、brand は事業者が kalori に登録した公式の値、
 * estimate は AI 推定、mixed は項目ごとに公式と推定が混ざったもの(estimate と mixed は、推定と分かる表示が要る)
 */
export type Provenance = "official" | "brand" | "estimate" | "mixed";

export interface Food extends Nutrients {
  id: number;
  kind: FoodKind;
  name: string;
  brand: string | null;
  /** 栄養値の基準量(例: 100g、1食) */
  baseLabel: string;
  /** 基準量のグラム数(分からなければ null) */
  baseGrams: number | null;
  /** 出どころの ID(食品成分表の食品番号、kalori の商品 ID など) */
  sourceRef: string | null;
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
  /** 食品の出典の種類(出典の表示と、推定値の印に使う) */
  kind: FoodKind | null;
  provenance: Provenance | null;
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
  /** プロモードで選んだテンプレート(自由に設定するモードでは null。手順6) */
  template?: GoalTemplateId | null;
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

/** 履歴(GET /history)の1件。同じ食品は、いちばん新しい記録だけ */
export interface HistoryItem {
  food: Food;
  /** いちばん新しい記録の、食べた量(%)と日付 */
  ratio: number;
  date: string;
}

/** kalori の検索結果の1件(保存しない。記録したときだけ、その人の記録として保存する) */
export interface KaloriItem {
  /** kalori の商品 ID */
  id: number;
  name: string;
  /** チェーン名(無いこともある) */
  shop: string | null;
  /** 1食あたり。不明な項目は null */
  kcal: number | null;
  protein: number | null;
  fat: number | null;
  carbs: number | null;
  provenance: Provenance | null;
  /** 出典のページ(kalori.jp)。表示するときは必ずこのリンクを添える */
  url: string;
}

/** kalori の検索(GET /kalori/search)の応答 */
export type KaloriSearchResult =
  | { configured: false }
  | { configured: true; items: KaloriItem[]; total: number; nextOffset: number | null; release: string | null };

/** レシピ・メニューグループの1品(食品と量) */
export interface PortionItem {
  food: Food;
  /** 食品の基準量に対する % */
  ratio: number;
}

/** レシピ(食材の組み合わせ)。食品(kind = recipe)の栄養値は、材料の合計を servings で割った1食分 */
export interface RecipeDetail {
  food: Food;
  servings: number;
  items: PortionItem[];
}

/** メニューグループ(何品かをまとめて記録するテンプレート。家族で共有) */
export interface MenuGroup {
  id: number;
  name: string;
  items: PortionItem[];
}

/** マイメニューのタブ(GET /my) */
export interface MyMenus {
  /** 家族が作った・登録した食品(手入力・写真・レシピ・Open Food Facts から登録した商品)。よく使う順 */
  foods: Food[];
  groups: MenuGroup[];
}

/** Open Food Facts の栄養値(不明な項目は null) */
export interface OffNutrients {
  kcal: number | null;
  protein: number | null;
  fat: number | null;
  carbs: number | null;
}

/** Open Food Facts の値の基準量(100g か 1食) */
export interface OffBasis {
  /** 「100g」「100ml」「1食」 */
  label: string;
  /** 基準量のグラム数(分からなければ null) */
  grams: number | null;
  nutrients: OffNutrients;
}

/** Open Food Facts の商品(保存しない。家族が確かめて登録したときだけ、食品として保存する) */
export interface OffProduct {
  code: string;
  name: string | null;
  brand: string | null;
  /** 内容量(例: 「500g」) */
  quantity: string | null;
  /** 1食の量の表示(例: 「30g」) */
  servingSize: string | null;
  /** 商品ページ(出典のリンク) */
  url: string;
  per100: OffBasis | null;
  perServing: OffBasis | null;
}

/** バーコードで Open Food Facts を探した結果 */
export type OffLookup = { status: "found"; product: OffProduct } | { status: "not_found" } | { status: "error"; error: string };

/** バーコードの検索(GET /barcode/:code)。家族の食品に無いときだけ、Open Food Facts も探す(off) */
export interface BarcodeResult {
  code: string;
  foods: Food[];
  off: OffLookup | null;
}

/** 体重の記録(手順5)。time は日本時間の HH:MM */
export interface WeightRecord {
  id: number;
  personId: number;
  date: string;
  time: string;
  kg: number;
  bodyFat: number | null;
  source: "shortcut" | "manual";
}

/** グラフ用の1日分(摂取カロリーの合計と、その日いちばん早い時刻の体重)。記録の無い値は null */
export interface TrendDay {
  date: string;
  kcal: number | null;
  /** その日の記録の件数(少ない日は、カロリーが実際より少ない可能性がある) */
  entries: number;
  weight: number | null;
}

/** 記録する人と、その人の食べた量(家族の分をまとめて記録する。13-15) */
export interface PersonPortion {
  personId: number;
  ratio: number;
}
