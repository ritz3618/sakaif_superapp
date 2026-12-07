/**
 * Claude のコネクタに出す道具(手順6の写真登録、引き継ぎメモ 13-11)。
 * 流れ(ユーザー決定 2026-12-05): チャットに貼った栄養成分表示の写真を Claude が読み、値をチャットで見せ、
 * 使う人が OK と言ってから register_food で登録する(kind = photo。家族の食品になり、マイメニューで直せる)。
 * - search_foods: 同じ食品がもう登録されていないかを確かめる(読み取りだけ)。
 *   kalori の商品は返さない(kalori の値を外のサービスに渡すことは、規約の再配布に当たるおそれがあるため。13-12)。
 * - register_food: 家族の食品に登録する。
 */
import type { FeatureRequestContext } from "../../../core/server/feature-api";
import type { Food } from "../shared/types";
import type { McpTool } from "./mcp";
import { getFood, insertFood, searchFoods, type FoodInput } from "./repo";

export const MCP_INSTRUCTIONS =
  "SABU6 の食事記録(家族の食品データベース)に、食品の栄養成分表示を登録するための道具です。" +
  "使う人が栄養成分表示の写真を貼ったら、写真から名前・基準量(1袋・1個・100g など)・エネルギー(kcal)・たんぱく質・脂質・炭水化物を読み取り、" +
  "まず search_foods で同じ食品がないか確かめてください。そのうえで、読み取った値を表にしてチャットで見せ、" +
  "使う人が「OK」などと確認してから register_food を呼んでください。確認の前に登録してはいけません。" +
  "読めない値や自信のない値は、推測で埋めずに使う人に聞いてください。";

const fmt = (n: number) => String(Math.round(n * 10) / 10);

function foodLine(food: Food): string {
  const base = food.baseGrams !== null && food.baseLabel !== `${food.baseGrams}g` ? `${food.baseLabel}(${fmt(food.baseGrams)}g)` : food.baseLabel;
  return `- ${food.name}${food.brand ? `(${food.brand})` : ""}: ${base}あたり ${fmt(food.kcal)} kcal、P ${fmt(food.protein)} g、F ${fmt(food.fat)} g、C ${fmt(food.carbs)} g`;
}

export function mealMcpTools(
  ctx: FeatureRequestContext,
  validate: (raw: Record<string, unknown>) => Omit<FoodInput, "kind"> | string,
): McpTool[] {
  return [
    {
      name: "search_foods",
      title: "家族の食品を探す",
      description:
        "SABU6 の食事記録に登録済みの食品を、名前で探します(同じ食品を二重に登録しないため、register_food の前に使います)。" +
        "Search the family's food database by name before registering a new food.",
      inputSchema: {
        type: "object",
        properties: { query: { type: "string", description: "食品の名前(例: プロテインバー チョコ)" } },
        required: ["query"],
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
      async call(args) {
        const query = typeof args.query === "string" ? args.query.trim().slice(0, 60) : "";
        if (!query) return { text: "query に食品の名前を入れてください。", isError: true };
        const foods = (await searchFoods(ctx.db, query, ctx.user.id, 20)).filter((f) => f.kind !== "kalori").slice(0, 10);
        if (foods.length === 0) return { text: `「${query}」に当たる食品は、まだ登録されていません。` };
        return { text: `「${query}」で見つかった食品(最大10件):\n${foods.map(foodLine).join("\n")}` };
      },
    },
    {
      name: "register_food",
      title: "栄養成分表示を登録する",
      description:
        "栄養成分表示から読み取った値で、食品を SABU6 の家族の食品(マイメニュー)に登録します。" +
        "必ず、読み取った値をチャットで使う人に見せ、使う人が確認(OK)してから呼んでください。" +
        "値は表示のとおりに入れます。表示が「100gあたり」なら base_label は「100g」、base_grams は 100。" +
        "「1袋(45g)あたり」なら base_label は「1袋」、base_grams は 45。エネルギーが kJ だけなら 4.184 で割って kcal にします。" +
        "炭水化物は「炭水化物」の値です(糖質と食物繊維に分かれているときは、その合計)。" +
        "Register a food from a nutrition label. Only call after the user has confirmed the values you read.",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string", description: "商品名(60文字まで)" },
          brand: { type: "string", description: "メーカー・ブランド(分かれば。40文字まで)" },
          base_label: { type: "string", description: "表示の基準量(例: 1袋、1本、100g)" },
          base_grams: { type: ["number", "null"], description: "基準量のグラム数(分かれば。ml の飲み物などは null)" },
          kcal: { type: "number", description: "エネルギー(kcal)" },
          protein: { type: "number", description: "たんぱく質(g)" },
          fat: { type: "number", description: "脂質(g)" },
          carbs: { type: "number", description: "炭水化物(g)" },
        },
        required: ["name", "base_label", "kcal", "protein", "fat", "carbs"],
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      async call(args) {
        const input = validate({
          name: args.name,
          brand: args.brand ?? "",
          baseLabel: args.base_label,
          baseGrams: args.base_grams ?? null,
          kcal: args.kcal,
          protein: args.protein,
          fat: args.fat,
          carbs: args.carbs,
        });
        if (typeof input === "string") return { text: `登録できませんでした: ${input}`, isError: true };
        const id = await insertFood(ctx.db, { ...input, kind: "photo" }, ctx.user.id);
        const food = await getFood(ctx.db, id);
        return {
          text: `登録しました。\n${food ? foodLine(food) : input.name}\nSABU6 の食事記録で、食品を追加するときの検索とマイメニューに出ます(マイメニューで直せます)。`,
        };
      },
    },
  ];
}
