/** 食事記録の画面とサーバーで共通の型(引き継ぎメモ 13 節) */
import type { BaseEstimate } from "./energy";
import type { GoalTemplateId } from "./goal";
import type { PfcRule } from "./goal-modes";
import type { ActivityLevel } from "./activity";
import type { HealthIntakeDay } from "./health";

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
  /** 筋トレのメッツ(空なら標準。設定で変える。shared/energy.ts) */
  exerciseMets: number | null;
}

/** rough はざっくり記録(2026-12-23)。検索・マイメニューには出さず、履歴にだけ出る */
export type FoodKind = "mext" | "kalori" | "off" | "manual" | "photo" | "menu" | "recipe" | "rough";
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
/** 記録したときの応答: 開いていた人の1日と、作った記録の ID(もう一度押して取り消すのに使う。2026-12-19) */
export type RecordResult = DayState & { created: number[] };

export interface EntryDetail extends Entry {
  food: Food | null;
  /** 食べた人を変えるときの候補(家族の並び。2026-12-15) */
  people: Person[];
}

/**
 * free = 自由に設定、pro = テンプレート(2026-12-26 に「プロモード」から名前を変えた。保存する値は pro のまま)、
 * maintain = 維持モード(その日の消費の推定が目標)、diet = ダイエットモード(目標体重と日付から逆算)。shared/goal-modes.ts
 */
export type GoalMode = "free" | "pro" | "maintain" | "diet";

/** 目標(人ごと) */
export interface Goal extends Nutrients {
  personId: number;
  effectiveFrom: string;
  mode: GoalMode;
  /** テンプレート(旧プロモード)で選んだテンプレート(ほかのモードでは null。手順6) */
  template?: GoalTemplateId | null;
  weight: number | null;
  bodyFatTarget: number | null;
  proteinPerKg: number | null;
  /** 目標体重(第二段階の体重予測に使う。共通の目標だけが持つ) */
  targetWeight?: number | null;
  /** ダイエットモードの「いつまでに」(YYYY-MM-DD) */
  targetDate?: string | null;
  /** 維持・ダイエットモードの PFC の決め方 */
  pfcRule?: PfcRule | null;
  /** -1 は全曜日共通、0(日)〜6(土)は曜日別(第二段階)。省略は共通 */
  weekday?: number;
}

/** その日だけの目標の変更(第二段階。13-5)。cheat = チートデイ、free = 切れ食い */
export type DayModeId = "cheat" | "free";

export interface DayMode {
  mode: DayModeId;
  /** チートデイの炭水化物(体重1kgあたりの g) */
  carbsPerKg: number | null;
  /** チートデイにしたときの体重(kg) */
  weight: number | null;
}

/** その日の目標がどこから来たか */
export type GoalSource = "common" | "weekday";

/** その日の目標(優先順: その日だけの変更 > 曜日別 > 共通。13-5 で確定) */
export interface DayGoal {
  /** 判定に使う目標(その日だけの変更を反映したもの) */
  goal: Goal | null;
  /** その日だけの変更の前の目標 */
  base: Goal | null;
  source: GoalSource | null;
  dayMode: DayMode | null;
}

export type BmrFormula = "mifflin" | "katch";
export type Sex = "male" | "female";

/** 基礎代謝の計算に使う、体のデータ(人ごと。空でもよい) */
export interface BodyProfile {
  sex: Sex | null;
  /** YYYY-MM-DD */
  birthDate: string | null;
  heightCm: number | null;
  bmrFormula: BmrFormula;
  /** 標準的な維持カロリーに使う活動レベル */
  activityLevel: ActivityLevel;
}

/** その日の歩数など(ヘルスケアから受け取った、1日の合計) */
export interface ActivityDay {
  date: string;
  steps: number | null;
  distanceKm: number | null;
  activeKcal: number | null;
  /** 最後に受け取った時刻(ISO) */
  updatedAt: string;
}

/** 1日の画面の「消費カロリーの目安」(GET /energy) */
export interface EnergyState {
  personId: number;
  date: string;
  /** 歩数を受け取れる人(合言葉の持ち主 = 自分)か */
  receivesSteps: boolean;
  weight: number | null;
  age: number | null;
  bmr: BmrResult;
  activityLevel: ActivityLevel;
  /** 活動レベルの値(18歳未満は null) */
  activityFactor: number | null;
  /** 標準的な維持カロリー(基礎代謝 × 活動レベル。参考) */
  maintenance: number | null;
  activity: ActivityDay | null;
  /** 歩行で増えた分(その日の歩数から。安静の 1 メッツ分を除く。2026-12-10 から) */
  walking: { minutes: number; kcal: number } | null;
  /** その日より前の7日の平均歩数(歩数のある日だけ) */
  stepsAvg7: number | null;
  /** 推定維持カロリー(食事と体重の記録から出す実測。昨日までの4週) */
  measured: TdeeResult;
  /** その日の目標カロリー */
  goalKcal: number | null;
  /** その日に筋トレした(「した」の印か、筋トレ記録がある)か */
  exercised: boolean;
  /**
   * 1回の筋トレの分 = (メッツ − 1) × 時間 × 体重(shared/energy.ts)。その日の時間の記録が無ければ標準の時間。
   * kcal: 体重がわからなければ null。minutesRecorded: その日の時間の記録があるか
   * fromTraining: その日の時間とメッツが、筋トレ記録から来たか(2026-12-16)
   */
  exercise: { mets: number; metsIsDefault: boolean; minutes: number; minutesRecorded: boolean; fromTraining: boolean; kcal: number | null };
  /** 運動しない日の維持カロリー(基礎代謝 + 生活。4週の推定維持カロリーから、歩行と筋トレの平均を引く) */
  base: BaseEstimate;
  /** その日の推定消費(運動しない日 + その日の歩行 + 筋トレした日は1回の分) */
  dayEstimate: { kcal: number; base: number; walking: number; exercise: number } | null;
  /** その日に食べた量(kcal。SABU6 の記録、無ければ取り込んだ合計。先の日は null) */
  intake: number | null;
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
  /** その日だけの変更の前の目標・目標の出どころ・その日だけの変更(第二段階) */
  base: Goal | null;
  goalSource: GoalSource | null;
  dayMode: DayMode | null;
  /** 体重(チートデイの炭水化物の計算に使う。いちばん新しい記録か、目標の体重) */
  latestWeight: number | null;
  entries: Entry[];
  /** 週のふりかえり(今日の画面で、月曜だけ) */
  review: WeeklyReview | null;
  /** その日の前の7日の、記録のあった日の平均(PFC バランスの「7日平均」。記録が無ければ null) */
  weekAverage: { intake: Nutrients; days: number } | null;
  /**
   * ヘルスケアとのやりとり(2026-12-10)。imported: ヘルスケアから取り込んだその日の合計。
   * sent: その日の合計をヘルスケアに書いた値と日時。gap は、書いたあとの直しの差(ヘルスケアの方が多ければ正。差が無ければ null)
   * exportFrom: ヘルスケアに書き始める日(その人の設定。空なら書かない)
   */
  health: { imported: HealthIntakeDay | null; sent: { kcal: number; sentAt: string; gap: number | null } | null; exportFrom: string | null };
}

/** 栄養素ごとの達成の状態 */
export type Achievement = "ok" | "under" | "over";

/** 履歴(GET /history)の1件。同じ食品は、いちばん新しい記録だけ */
export interface HistoryItem {
  food: Food;
  /** いちばん新しい記録の、食べた量(%)と日付。まだ食べていないマイメニューの食品は 100% と null(2026-12-19) */
  ratio: number;
  date: string | null;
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
  /** SABU6 の記録が無く、ヘルスケアから取り込んだ合計を使った日(2026-12-10) */
  imported: boolean;
  weight: number | null;
  /** その日の歩数(ヘルスケアからショートカットで受け取った値。2026-12-09) */
  steps: number | null;
}

/** 記録する人と、その人の食べた量(家族の分をまとめて記録する。13-15) */
export interface PersonPortion {
  personId: number;
  ratio: number;
}

/** 1日分の摂取量と、その日の目標(週平均・ふりかえり・推定消費カロリーに使う) */
export interface DayIntake {
  date: string;
  intake: Nutrients;
  entries: number;
  /** SABU6 の記録が無く、ヘルスケアから取り込んだ合計を使った日(2026-12-10) */
  imported: boolean;
  goal: Goal | null;
  dayMode: DayModeId | null;
  /** その日いちばん早い時刻の体重 */
  weight: number | null;
}

/** 1週間(月〜日)のまとめ */
export interface WeekSummary {
  /** 月曜の日付 */
  start: string;
  /** 記録のあった日数 */
  recordedDays: number;
  /** 記録のあった日の平均(kcal・g) */
  avgIntake: Nutrients | null;
  /** 記録のあった日の、目標の平均 */
  avgGoal: Nutrients | null;
  /** P・F・C がすべて達成の日数(切れ食いの日は数えない) */
  achievedDays: number;
  /** 判定した日数(記録があり、目標があり、切れ食いでない日) */
  judgedDays: number;
  /** 目標を超えた日数(カロリー・脂質・炭水化物) */
  overDays: { kcal: number; fat: number; carbs: number };
  /** その週の体重の変化(kg。直線の傾き × 7。記録が足りなければ null) */
  weightChange: number | null;
}

/** 週のふりかえり(さぶろーの口調。先週の分) */
export interface WeeklyReview {
  week: WeekSummary;
  lines: string[];
}

/** 推定消費カロリー(実測ベース。13-6) */
export type TdeeResult =
  | { status: "ok"; kcal: number; avgIntake: number; kgPerWeek: number; coverage: number; lowAccuracy: boolean }
  | { status: "too_few_records"; recordedDays: number; needed: number }
  | { status: "too_few_weights" };

export interface BmrResult {
  formula: BmrFormula;
  kcal: number | null;
  /** 計算に足りないもの(画面で知らせる) */
  missing: string[];
}

/** 体重予測(今の食べ方のまま。13-6) */
export interface Prediction {
  /** 直近7日の平均摂取カロリー */
  recentIntake: number;
  /** 1日あたりの体重の変化(kg) */
  kgPerDay: number;
  /** 今日の体重(直線の今日の値) */
  today: number;
  /** 7日ごとの予測(90日先まで) */
  points: { date: string; kg: number }[];
  targetWeight: number | null;
  /** 目標体重に届く日(届かない向きなら null) */
  targetDate: string | null;
  /** toward = 近づく、away = 離れる、flat = ほとんど変わらない、reached = もう届いている */
  direction: "toward" | "away" | "flat" | "reached" | null;
  /** 目標体脂肪率に届く日(手入力の体脂肪率と目標体脂肪率があるときだけ) */
  bodyFat: { current: number; target: number; date: string | null } | null;
}

/** 分析(GET /analysis) */
export interface Analysis {
  period: number;
  from: string;
  to: string;
  tdee: TdeeResult;
  bmr: BmrResult;
  prediction: Prediction | null;
  /** 新しい週が先頭。今週(途中)を含む */
  weeks: WeekSummary[];
  review: WeeklyReview | null;
}

/** 設定の画面: ヘルスケアとの食事のデータのやりとり(自分の分。2026-12-10) */
export interface HealthStatus {
  personId: number;
  /** 取り込んだ分: 日数と期間 */
  intake: { days: number; from: string | null; to: string | null };
  /** 書き込み: 書いた日数・最後に書いた日時・書き始める日(空なら書かない) */
  export: { days: number; lastSentAt: string | null; from: string | null };
}
