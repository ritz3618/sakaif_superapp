/**
 * ざっくり記録(2026-12-23 ユーザー指定): 外食・旅行・帰省のときなど、何を食べたか細かく覚えていない食事を、
 * 「どんな食事か・どれくらい食べたか・中身の傾向・多かったもの・お酒や甘いもの」から、カロリーと PFC の目安で記録する。
 *
 * 目安の作り方:
 * - 食事の種類ごとに、代表的な1食の献立(食品と量)を決め、文部科学省「日本食品標準成分表(八訂)増補2023年」の
 *   値(可食部100gあたり)から合計する。使う値は下の MEXT に写してあり、テストで成分表の値と同じか確かめる。
 *   献立と量は「よくある1人前」として決めたもの(公的な決まりではない)。
 * - 量・中身の傾向・多かったものは、決まった倍率で増減する(これも目安。公的な根拠のある倍率ではない)。
 *   たんぱく質・脂質・炭水化物を変えた分のカロリーは、1g あたり 4・9・4 kcal で足し引きする。
 * - お酒はビール(淡色)350ml、甘いものはいちごのショートケーキ1切れ(100g)を1つとして足す。
 * 記録の前に、名前と数字を直せる。
 */
import type { Nutrients } from "./types";

/** 成分表から写した値(食品番号 → 食品名・100gあたりの kcal・たんぱく質・脂質・炭水化物) */
export const MEXT: Record<string, readonly [name: string, kcal: number, protein: number, fat: number, carbs: number]> = {
  "01034": ["こむぎ ［パン類］ ロールパン", 309, 10.1, 9, 48.6],
  "01035": ["こむぎ ［パン類］ クロワッサン リッチタイプ", 438, 7.9, 26.8, 43.9],
  "01039": ["こむぎ ［うどん・そうめん類］ うどん ゆで", 95, 2.6, 0.4, 21.6],
  "01048": ["こむぎ ［中華めん類］ 中華めん ゆで", 133, 4.9, 0.6, 29.2],
  "01064": ["こむぎ ［マカロニ・スパゲッティ類］ マカロニ・スパゲッティ ゆで", 150, 5.8, 0.9, 32.2],
  "01088": ["こめ ［水稲めし］ 精白米 うるち米", 156, 2.5, 0.3, 37.1],
  "01111": ["こめ ［うるち米製品］ おにぎり", 170, 2.7, 0.3, 39.4],
  "02020": ["＜いも類＞ じゃがいも 塊茎 皮なし フライドポテト （市販冷凍食品を揚げたもの）", 229, 2.9, 10.6, 32.4],
  "06016": ["えだまめ ゆで", 118, 11.5, 6.1, 8.9],
  "10136": ["＜魚類＞ （さけ・ます類） しろさけ 焼き", 160, 29.1, 5.1, 0.1],
  "10144": ["＜魚類＞ （さけ・ます類） たいせいようさけ 養殖 皮つき 生", 218, 20.1, 16.5, 0.1],
  "10253": ["＜魚類＞ （まぐろ類） くろまぐろ 天然 赤身 生", 115, 26.4, 1.4, 0.1],
  "10400": ["＜魚類＞ きす 天ぷら", 234, 18.4, 15.2, 7.8],
  "11046": ["＜畜肉類＞ うし ［乳用肥育牛肉］ ばら 脂身つき 生", 381, 12.8, 39.4, 0.3],
  "11195": ["＜畜肉類＞ ぶた ［その他］ 焼き豚", 166, 19.4, 8.2, 5.1],
  "12005": ["鶏卵 全卵 ゆで", 134, 12.5, 10.4, 0.3],
  "13003": ["＜牛乳及び乳製品＞ （液状乳類） 普通牛乳", 61, 3.3, 3.8, 4.8],
  "15170": ["＜ケーキ・ペストリー類＞ ショートケーキ いちご", 314, 6.9, 14.7, 42.7],
  "16006": ["＜アルコール飲料類＞ （醸造酒類） ビール 淡色", 39, 0.3, 0, 3.1],
  "16053": ["＜その他＞ （炭酸飲料類） コーラ", 46, 0.1, 0, 11.4],
  "17029": ["＜調味料類＞ （だし類） めんつゆ ストレート", 44, 2.2, 0, 8.7],
  "17033": ["＜調味料類＞ （調味ソース類） ミートソース", 96, 3.8, 5, 10.1],
  "17102": ["＜調味料類＞ （調味ソース類） すし酢 にぎり用", 70, 0.2, 0, 14.3],
  "17142": ["＜調味料類＞ （だし類） ラーメンスープ 濃縮 しょうゆ味 ストレートしょうゆ味", 157, 3.3, 11.7, 9.9],
  "18002": ["中国料理 点心類 ぎょうざ", 209, 6.9, 11.3, 22.3],
  "18005": ["洋風料理 スープ類 コーンクリームスープ コーンクリームスープ", 62, 1.7, 2.6, 8.5],
  "18024": ["和風料理 和え物類 青菜の白和え", 81, 4.2, 3.4, 10.5],
  "18028": ["和風料理 汁物類 とん汁", 26, 1.5, 1.5, 2],
  "18031": ["和風料理 煮物類 牛飯の具", 122, 4.1, 9.4, 6.4],
  "18035": ["和風料理 煮物類 筑前煮", 85, 4.4, 3.5, 10.2],
  "18036": ["和風料理 煮物類 肉じゃが", 78, 4.3, 1.3, 13],
  "18039": ["韓国料理 和え物類 もやしのナムル", 70, 3.1, 4.5, 5.7],
  "18041": ["洋風料理 カレー類 ポークカレー", 116, 2.8, 8.6, 7.7],
  "18050": ["洋風料理 ハンバーグステーキ類 合いびきハンバーグ", 197, 13.4, 12.2, 10],
  "18054": ["和風料理 その他 とりから揚げ", 204, 15.6, 10.1, 16.1],
  "18057": ["中国料理 菜類 チャーハン", 206, 5, 5.2, 33.3],
};

/** 献立の1品(画面に出す名前・食品番号・g) */
export type RoughPart = { label: string; code: string; grams: number };

export type RoughScene = {
  id: string;
  label: string;
  /** 代表的な1食の献立 */
  parts: readonly RoughPart[];
  /** 選んだときに、お酒の杯数を最初からこれにする(居酒屋) */
  drinks?: number;
};

const rice = (grams: number): RoughPart => ({ label: `ご飯 ${grams}g`, code: "01088", grams });

export const ROUGH_SCENES: readonly RoughScene[] = [
  {
    id: "teishoku",
    label: "定食・和食",
    parts: [
      rice(200),
      { label: "焼き魚(鮭)80g", code: "10136", grams: 80 },
      { label: "煮物 80g", code: "18035", grams: 80 },
      { label: "豚汁 200g", code: "18028", grams: 200 },
      { label: "和え物 60g", code: "18024", grams: 60 },
    ],
  },
  { id: "don", label: "丼もの", parts: [rice(250), { label: "牛丼の具 150g", code: "18031", grams: 150 }] },
  {
    id: "ramen",
    label: "ラーメン",
    parts: [
      { label: "中華めん(ゆで)230g", code: "01048", grams: 230 },
      { label: "スープ(濃縮しょうゆ)60g", code: "17142", grams: 60 },
      { label: "チャーシュー 30g", code: "11195", grams: 30 },
      { label: "ゆで卵 半分", code: "12005", grams: 25 },
    ],
  },
  {
    id: "udon",
    label: "うどん・そば",
    parts: [
      { label: "うどん(ゆで)250g", code: "01039", grams: 250 },
      { label: "つゆ 150g", code: "17029", grams: 150 },
      { label: "天ぷら 40g", code: "10400", grams: 40 },
    ],
  },
  {
    id: "pasta",
    label: "パスタ",
    parts: [
      { label: "スパゲッティ(ゆで)250g", code: "01064", grams: 250 },
      { label: "ミートソース 150g", code: "17033", grams: 150 },
    ],
  },
  { id: "curry", label: "カレー", parts: [rice(250), { label: "ポークカレー 200g", code: "18041", grams: 200 }] },
  {
    id: "yoshoku",
    label: "洋食",
    parts: [rice(200), { label: "ハンバーグ 150g", code: "18050", grams: 150 }, { label: "コーンスープ 150g", code: "18005", grams: 150 }],
  },
  {
    id: "chuka",
    label: "中華",
    parts: [
      { label: "チャーハン 300g", code: "18057", grams: 300 },
      { label: "ぎょうざ 5個(120g)", code: "18002", grams: 120 },
    ],
  },
  {
    id: "fastfood",
    label: "ファストフード",
    parts: [
      { label: "バンズ 60g", code: "01034", grams: 60 },
      { label: "パティ 50g", code: "18050", grams: 50 },
      { label: "ポテト 135g", code: "02020", grams: 135 },
      { label: "コーラ 300ml", code: "16053", grams: 300 },
    ],
  },
  {
    id: "izakaya",
    label: "居酒屋",
    drinks: 2,
    parts: [
      { label: "から揚げ 100g", code: "18054", grams: 100 },
      { label: "枝豆 60g", code: "06016", grams: 60 },
      { label: "刺身(まぐろ)50g", code: "10253", grams: 50 },
      { label: "ポテト 80g", code: "02020", grams: 80 },
      { label: "おにぎり 100g", code: "01111", grams: 100 },
    ],
  },
  {
    id: "yakiniku",
    label: "焼肉",
    parts: [{ label: "カルビ(牛ばら)150g", code: "11046", grams: 150 }, rice(200), { label: "ナムル 50g", code: "18039", grams: 50 }],
  },
  {
    id: "sushi",
    label: "寿司",
    parts: [
      { label: "すし飯 250g", code: "01088", grams: 250 },
      { label: "すし酢 25g", code: "17102", grams: 25 },
      { label: "まぐろ 60g", code: "10253", grams: 60 },
      { label: "サーモン 40g", code: "10144", grams: 40 },
      { label: "卵 30g", code: "12005", grams: 30 },
    ],
  },
  {
    id: "home",
    label: "家庭料理",
    parts: [
      rice(200),
      { label: "肉じゃが 200g", code: "18036", grams: 200 },
      { label: "から揚げ 80g", code: "18054", grams: 80 },
      { label: "豚汁 200g", code: "18028", grams: 200 },
      { label: "和え物 60g", code: "18024", grams: 60 },
    ],
  },
  {
    id: "cafe",
    label: "パン・カフェ",
    parts: [
      { label: "クロワッサン 45g", code: "01035", grams: 45 },
      { label: "ロールパン 60g", code: "01034", grams: 60 },
      { label: "カフェラテ(牛乳150ml)", code: "13003", grams: 150 },
    ],
  },
  {
    id: "light",
    label: "軽食",
    parts: [
      { label: "おにぎり 2個(200g)", code: "01111", grams: 200 },
      { label: "ゆで卵 1個(50g)", code: "12005", grams: 50 },
    ],
  },
  { id: "sweets", label: "おやつ", parts: [{ label: "ショートケーキ 1切れ(100g)", code: "15170", grams: 100 }] },
];

/** どれくらい食べたか(1食の献立に掛ける) */
export const ROUGH_AMOUNTS = [
  { id: "half", label: "半分", factor: 0.5 },
  { id: "less", label: "少なめ", factor: 0.75 },
  { id: "normal", label: "ふつう", factor: 1 },
  { id: "more", label: "多め", factor: 1.3 },
  { id: "lots", label: "たくさん", factor: 1.6 },
] as const;

/** 中身の傾向(たんぱく質・脂質・炭水化物にそれぞれ掛ける) */
export const ROUGH_STYLES = [
  { id: "healthy", label: "ヘルシー", factors: { protein: 1, fat: 0.7, carbs: 0.9 } },
  { id: "normal", label: "ふつう", factors: { protein: 1, fat: 1, carbs: 1 } },
  { id: "rich", label: "こってり・ジャンキー", factors: { protein: 1, fat: 1.4, carbs: 1.1 } },
] as const;

/** 多かったもの(いくつでも選べる。選んだものに 1.3 を掛ける) */
export const ROUGH_RICH_IN = [
  { id: "protein", label: "たんぱく質(肉・魚・卵)" },
  { id: "fat", label: "脂質(揚げ物・脂身)" },
  { id: "carbs", label: "炭水化物(ご飯・麺・パン)" },
] as const;
export const RICH_IN_FACTOR = 1.3;

/** お酒1杯・甘いもの1つ */
export const DRINK: RoughPart = { label: "ビール 350ml", code: "16006", grams: 350 };
export const SWEET: RoughPart = { label: "ショートケーキ 1切れ(100g)", code: "15170", grams: 100 };
export const DRINKS_MAX = 10;

export type RoughAmount = (typeof ROUGH_AMOUNTS)[number]["id"];
export type RoughStyle = (typeof ROUGH_STYLES)[number]["id"];
export type RoughRichIn = (typeof ROUGH_RICH_IN)[number]["id"];

export type RoughChoice = {
  scene: string;
  amount: RoughAmount;
  style: RoughStyle;
  richIn: readonly RoughRichIn[];
  drinks: number;
  sweets: number;
};

export const defaultRoughChoice = (scene = ROUGH_SCENES[0]!.id): RoughChoice => ({
  scene,
  amount: "normal",
  style: "normal",
  richIn: [],
  drinks: ROUGH_SCENES.find((s) => s.id === scene)?.drinks ?? 0,
  sweets: 0,
});

/** 献立の合計(成分表の値 × g / 100) */
export function partsTotal(parts: readonly RoughPart[]): Nutrients {
  const total = { kcal: 0, protein: 0, fat: 0, carbs: 0 };
  for (const part of parts) {
    const row = MEXT[part.code];
    if (!row) throw new Error(`成分表の値がありません: ${part.code}`);
    const rate = part.grams / 100;
    total.kcal += row[1] * rate;
    total.protein += row[2] * rate;
    total.fat += row[3] * rate;
    total.carbs += row[4] * rate;
  }
  return total;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** 選んだことから、1食の目安(kcal は整数、PFC は 0.1g) */
export function estimateRough(choice: RoughChoice): Nutrients {
  const scene = ROUGH_SCENES.find((s) => s.id === choice.scene) ?? ROUGH_SCENES[0]!;
  const amount = ROUGH_AMOUNTS.find((a) => a.id === choice.amount)?.factor ?? 1;
  const style = ROUGH_STYLES.find((s) => s.id === choice.style)?.factors ?? ROUGH_STYLES[1].factors;
  const base = partsTotal(scene.parts);
  const factor = (key: "protein" | "fat" | "carbs") => style[key] * (choice.richIn.includes(key) ? RICH_IN_FACTOR : 1);
  const protein = base.protein * amount * factor("protein");
  const fat = base.fat * amount * factor("fat");
  const carbs = base.carbs * amount * factor("carbs");
  // 成分表の kcal に量を掛け、PFC を変えた分だけ 4・9・4 kcal/g で足し引きする
  let kcal = base.kcal * amount + 4 * (protein - base.protein * amount) + 9 * (fat - base.fat * amount) + 4 * (carbs - base.carbs * amount);
  const extras = [
    ...Array.from({ length: clampCount(choice.drinks) }, () => DRINK),
    ...Array.from({ length: clampCount(choice.sweets) }, () => SWEET),
  ];
  const extra = partsTotal(extras);
  kcal += extra.kcal;
  return {
    kcal: Math.round(kcal),
    protein: round1(protein + extra.protein),
    fat: round1(fat + extra.fat),
    carbs: round1(carbs + extra.carbs),
  };
}

const clampCount = (n: number) => (Number.isFinite(n) ? Math.min(DRINKS_MAX, Math.max(0, Math.round(n))) : 0);

/** 記録の名前(例: 「ざっくり: ラーメン(多め・こってり・脂質多め・お酒2杯)」) */
export function roughName(choice: RoughChoice): string {
  const scene = ROUGH_SCENES.find((s) => s.id === choice.scene) ?? ROUGH_SCENES[0]!;
  const notes: string[] = [];
  if (choice.amount !== "normal") notes.push(ROUGH_AMOUNTS.find((a) => a.id === choice.amount)!.label);
  if (choice.style === "healthy") notes.push("ヘルシー");
  if (choice.style === "rich") notes.push("こってり");
  const short = { protein: "たんぱく質", fat: "脂質", carbs: "炭水化物" } as const;
  for (const r of ROUGH_RICH_IN) if (choice.richIn.includes(r.id)) notes.push(`${short[r.id]}多め`);
  const drinks = clampCount(choice.drinks);
  const sweets = clampCount(choice.sweets);
  if (drinks > 0) notes.push(`お酒${drinks}杯`);
  if (sweets > 0) notes.push(sweets === 1 ? "甘いもの" : `甘いもの${sweets}つ`);
  return `ざっくり: ${scene.label}${notes.length > 0 ? `(${notes.join("・")})` : ""}`;
}

/** ざっくり記録の食品の基準量の表示 */
export const ROUGH_BASE_LABEL = "1食(目安)";
