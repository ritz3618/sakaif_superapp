/**
 * 食品の出典(13-4・13-12)。
 * - kalori: 出典が kalori であることと、API が返した商品ページへのリンクが必須。推定値(estimate・mixed)は推定と分かる表示を出す。
 * - 食品成分表: 文部科学省の利用規約に従い、出典と「加工して作成」を書く。
 */
import { KALORI_SOURCE, MEXT_SOURCE } from "../shared/sources";
import type { Food, FoodKind, Provenance } from "../shared/types";
import { KIND_LABELS } from "./format";

export const PROVENANCE_LABELS: Record<Provenance, string> = {
  official: "公式の値",
  brand: "事業者が登録した公式の値",
  estimate: "AI による推定値",
  mixed: "一部が AI による推定値",
};

export function isEstimate(provenance: Provenance | null): boolean {
  return provenance === "estimate" || provenance === "mixed";
}

export function SourceNote({ food }: { food: Pick<Food, "kind" | "sourceUrl" | "provenance"> & { kind: FoodKind } }) {
  if (food.kind === "mext") {
    return (
      <p className="meal-source">
        出典:{" "}
        <a href={MEXT_SOURCE.url} target="_blank" rel="noopener noreferrer">
          {MEXT_SOURCE.title}
        </a>
        {MEXT_SOURCE.note}
      </p>
    );
  }
  if (food.kind === "kalori") {
    return (
      <p className="meal-source">
        出典:{" "}
        <a href={food.sourceUrl ?? KALORI_SOURCE.url} target="_blank" rel="noopener noreferrer">
          {KALORI_SOURCE.title}(商品ページ)
        </a>
        {food.provenance && (
          <span className={isEstimate(food.provenance) ? "meal-source__badge meal-source__badge--estimate" : "meal-source__badge"}>
            {PROVENANCE_LABELS[food.provenance]}
          </span>
        )}
      </p>
    );
  }
  return (
    <p className="meal-source">
      出典:{" "}
      {food.sourceUrl ? (
        <a href={food.sourceUrl} target="_blank" rel="noopener noreferrer">
          {KIND_LABELS[food.kind]}
        </a>
      ) : (
        KIND_LABELS[food.kind]
      )}
    </p>
  );
}
