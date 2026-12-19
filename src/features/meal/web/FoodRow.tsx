/** 食品の一覧の1行(検索・履歴・マイメニューで共通)。onAdd を渡すと、右に「＋」(押すとすぐ記録する)を出す */
import { scale } from "../shared/nutrition";
import type { Food } from "../shared/types";
import { baseText, grams, kcal } from "./format";
import { isEstimate } from "./SourceNote";

export function FoodRow({
  food,
  note,
  recorded,
  onPick,
  onEdit,
  onAdd,
  addState,
  ratio,
}: {
  food: Food;
  /** 渡すと、右のカロリーをこの量(%)で出し、下に量を添える(履歴: 「＋」は前回の量で記録するため) */
  ratio?: number;
  note?: string;
  /** 自分が記録したことのある kalori の商品(検索に出すときの印) */
  recorded?: boolean;
  onPick(): void;
  /** 渡すと、右に「編集」を出す */
  onEdit?(): void;
  /** 渡すと、右に「＋」を出す(押すと、この量ですぐ記録する) */
  onAdd?(): void;
  addState?: AddState;
}) {
  // 量を添えるときは、P・F・C もその量で出す(右のカロリーとそろえる)
  const shown = ratio === undefined ? food : scale(food, ratio);
  return (
    <li className={onEdit || onAdd ? "meal-food-row meal-food-row--edit" : "meal-food-row"}>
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
            {baseText(food)} ・ P {grams(shown.protein)} F {grams(shown.fat)} C {grams(shown.carbs)}
            {note && ` ・ ${note}`}
          </span>
        </span>
        <span className="meal-food__kcal">
          {kcal(shown.kcal)} kcal
          {ratio !== undefined && <small className="meal-food__ratio">{ratio}%</small>}
        </span>
      </button>
      {onAdd && <AddButton name={food.name} state={addState} onAdd={onAdd} />}
      {onEdit && (
        <button type="button" className="meal-food-row__edit" aria-label={`${food.name}を編集`} onClick={onEdit}>
          編集
        </button>
      )}
    </li>
  );
}

/** 「＋」の状態: 記録中・記録した回数 */
export interface AddState {
  busy: boolean;
  count: number;
  disabled: boolean;
}

/** 一覧の右の「＋」(カロミルと同じく、押すとすぐ記録する)。記録したあとの「✓」をもう一度押すと、取り消す */
export function AddButton({ name, state, onAdd }: { name: string; state?: AddState; onAdd(): void }) {
  const count = state?.count ?? 0;
  return (
    <button
      type="button"
      className={count > 0 ? "meal-add-button meal-add-button--done" : "meal-add-button"}
      aria-label={count > 0 ? `${name}の記録を取り消す` : `${name}をすぐ記録する`}
      disabled={state?.busy || state?.disabled}
      onClick={onAdd}
    >
      <span aria-hidden="true">{state?.busy ? "…" : count > 0 ? "✓" : "＋"}</span>
      {count > 1 && <span className="meal-add-button__count">{count}</span>}
    </button>
  );
}
