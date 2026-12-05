/**
 * 食品の出典。kalori の食品は、出典(kalori)の表示と、返ってきたページへのリンクが必須。
 * AI 推定の値には、推定と分かる表示を出す(kalori の規約。13-4)。
 */
import type { Food } from "../shared/types";
import { KIND_LABELS } from "./format";

const PROVENANCE_LABELS = { official: "公式の値", brand: "ブランド登録の値", estimate: "AI による推定値" } as const;

export function SourceNote({ food }: { food: Food }) {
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
      {food.provenance && (
        <span className={food.provenance === "estimate" ? "meal-source__badge meal-source__badge--estimate" : "meal-source__badge"}>
          {PROVENANCE_LABELS[food.provenance]}
        </span>
      )}
    </p>
  );
}
