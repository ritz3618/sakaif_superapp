/**
 * Open Food Facts で見つかった商品を、値を確かめてから食品として登録する画面(13-14)。
 * 栄養値は「1食あたり」と「100g あたり」のどちらでも登録できる(両方あれば、日本の表示に多い1食あたりで開く)。
 */
import { useState } from "react";
import type { FeatureScreenProps } from "../../../core/web/feature-api";
import type { Food, OffBasis, OffProduct } from "../shared/types";
import { FoodForm, type FoodPreset } from "./FoodForm";

function presetOf(product: OffProduct, basis: OffBasis | null): FoodPreset {
  return {
    name: product.name ?? "",
    brand: product.brand,
    baseLabel: basis?.label ?? "1食",
    baseGrams: basis?.grams ?? null,
    kcal: basis?.nutrients.kcal ?? null,
    protein: basis?.nutrients.protein ?? null,
    fat: basis?.nutrients.fat ?? null,
    carbs: basis?.nutrients.carbs ?? null,
  };
}

export function OffConfirm({
  apiFetch,
  product,
  onSaved,
  onCancel,
  saveLabel,
}: Pick<FeatureScreenProps, "apiFetch"> & { product: OffProduct; onSaved(food: Food): void | Promise<void>; onCancel(): void; saveLabel?: string }) {
  const choices = [
    product.perServing && { id: "serving" as const, label: "1食あたり", basis: product.perServing },
    product.per100 && { id: "100" as const, label: `${product.per100.label}あたり`, basis: product.per100 },
  ].filter((c): c is { id: "serving" | "100"; label: string; basis: OffBasis } => !!c);
  const [choice, setChoice] = useState(choices[0]?.id ?? null);
  const basis = choices.find((c) => c.id === choice)?.basis ?? null;

  return (
    <div className="meal-off">
      {(product.quantity || product.servingSize || choices.length > 1) && (
        <div className="panel meal-off__head">
          {(product.quantity || product.servingSize) && (
            <p className="note">
              {[product.quantity && `内容量: ${product.quantity}`, product.servingSize && `1食: ${product.servingSize}`].filter(Boolean).join(" ・ ")}
            </p>
          )}
          {choices.length > 1 && (
            <div className="meal-segment" role="group" aria-label="栄養値の基準量">
              {choices.map((c) => (
                <button key={c.id} type="button" aria-pressed={choice === c.id} className={choice === c.id ? "meal-segment__item meal-segment__item--on" : "meal-segment__item"} onClick={() => setChoice(c.id)}>
                  {c.label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      <FoodForm
        key={choice ?? "none"}
        apiFetch={apiFetch}
        preset={presetOf(product, basis)}
        off={{ code: product.code, url: product.url }}
        onSaved={onSaved}
        onCancel={onCancel}
        saveLabel={saveLabel}
      />
    </div>
  );
}
