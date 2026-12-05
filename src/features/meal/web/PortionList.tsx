/**
 * レシピの材料・メニューグループの中身の一覧(13-13)。
 * 1品ごとに量(g が分かる食品は g、それ以外は %)を出し、押すと量の部品が開く。「＋ 追加」で食品を探す画面を開く(記録はしない)。
 */
import { useState } from "react";
import type { FeatureScreenProps } from "../../../core/web/feature-api";
import { scale } from "../shared/nutrition";
import type { PortionItem } from "../shared/types";
import { AddFood } from "./AddFood";
import { kcal } from "./format";
import { amountText, RatioPicker } from "./RatioPicker";
import { isEstimate } from "./SourceNote";

export function PortionList({
  apiFetch,
  featureId,
  items,
  personId,
  addLabel,
  picking,
  onChange,
  onPicking,
}: Pick<FeatureScreenProps, "apiFetch"> & {
  featureId: string;
  items: PortionItem[];
  /** 材料を探すときの履歴のタブに使う人 */
  personId: number | null;
  addLabel: string;
  onChange(items: PortionItem[]): void;
  /** 食品を探す画面を開いているか(呼ぶ側が持つ。開いている間は、呼ぶ側の画面を隠してこの部品だけを出す) */
  picking: boolean;
  onPicking(picking: boolean): void;
}) {
  const [open, setOpen] = useState<number | null>(null);

  if (picking) {
    return (
      <AddFood
        apiFetch={apiFetch}
        featureId={featureId}
        picker={{
          title: addLabel,
          personId,
          onPick(food, ratio) {
            onChange([...items, { food, ratio }]);
            onPicking(false);
          },
          onCancel() {
            onPicking(false);
          },
        }}
      />
    );
  }

  return (
    <div className="meal-portions">
      {items.length === 0 && <p className="note">まだ入っていません。</p>}
      <ul className="meal-portions__list">
        {items.map((item, i) => {
          const n = scale(item.food, item.ratio);
          return (
            <li key={`${item.food.id}-${i}`} className="meal-portion">
              <button type="button" className="meal-portion__head" aria-expanded={open === i} onClick={() => setOpen(open === i ? null : i)}>
                <span className="meal-portion__name">
                  {item.food.name}
                  {item.food.brand && <span className="meal-food__brand">{item.food.brand}</span>}
                  {isEstimate(item.food.provenance) && <span className="meal-estimate">AI推定</span>}
                </span>
                <span className="meal-portion__amount">{amountText(item.ratio, item.food.baseLabel, item.food.baseGrams)}</span>
                <span className="meal-portion__kcal">{kcal(n.kcal)} kcal</span>
              </button>
              {open === i && (
                <div className="meal-portion__body">
                  <RatioPicker
                    value={item.ratio}
                    base={item.food}
                    baseGrams={item.food.baseGrams}
                    baseLabel={item.food.baseLabel}
                    onChange={(ratio) => onChange(items.map((it, j) => (j === i ? { ...it, ratio } : it)))}
                  />
                  <div className="buttons">
                    <button
                      type="button"
                      className="button--secondary button--small meal-danger"
                      onClick={() => {
                        setOpen(null);
                        onChange(items.filter((_, j) => j !== i));
                      }}
                    >
                      外す
                    </button>
                    <button type="button" className="button--secondary button--small" onClick={() => setOpen(null)}>
                      閉じる
                    </button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <div className="buttons">
        <button
          type="button"
          className="button--secondary"
          onClick={() => {
            setOpen(null);
            onPicking(true);
          }}
        >
          ＋ {addLabel}
        </button>
      </div>
    </div>
  );
}
