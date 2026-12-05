/** 食品の一覧の1行(検索・履歴・マイメニューで共通) */
import type { Food } from "../shared/types";
import { baseText, grams, kcal } from "./format";
import { isEstimate } from "./SourceNote";

export function FoodRow({
  food,
  note,
  recorded,
  onPick,
  onEdit,
}: {
  food: Food;
  note?: string;
  /** 自分が記録したことのある kalori の商品(検索に出すときの印) */
  recorded?: boolean;
  onPick(): void;
  /** 渡すと、右に「編集」を出す */
  onEdit?(): void;
}) {
  return (
    <li className={onEdit ? "meal-food-row meal-food-row--edit" : "meal-food-row"}>
      <button type="button" className="meal-food" onClick={onPick}>
        <span className="meal-food__main">
          <span className="meal-food__name">
            {food.name}
            {food.brand && <span className="meal-food__brand">{food.brand}</span>}
            {food.kind === "recipe" && <span className="meal-recorded">レシピ</span>}
            {recorded && <span className="meal-recorded">記録したことあり</span>}
            {isEstimate(food.provenance) && <span className="meal-estimate">AI推定</span>}
          </span>
          <span className="meal-food__sub">
            {baseText(food)} ・ P {grams(food.protein)} F {grams(food.fat)} C {grams(food.carbs)}
            {note && ` ・ ${note}`}
          </span>
        </span>
        <span className="meal-food__kcal">{kcal(food.kcal)} kcal</span>
      </button>
      {onEdit && (
        <button type="button" className="meal-food-row__edit" aria-label={`${food.name}を編集`} onClick={onEdit}>
          編集
        </button>
      )}
    </li>
  );
}
