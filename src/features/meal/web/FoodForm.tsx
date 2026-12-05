/**
 * 食品の手入力(マイメニュー。家族で共有の食品のデータに登録する)。栄養値は「基準量」(例: 1食、100g)あたり。
 * 直すときは onDeleted を渡すと「削除する」も出す(過去の記録は残る)。
 */
import { useState } from "react";
import type { FeatureScreenProps } from "../../../core/web/feature-api";
import type { Food } from "../shared/types";
import { errorText } from "./format";

const FIELDS = [
  { key: "kcal", label: "カロリー", unit: "kcal" },
  { key: "protein", label: "タンパク質", unit: "g" },
  { key: "fat", label: "脂質", unit: "g" },
  { key: "carbs", label: "炭水化物", unit: "g" },
] as const;

type Draft = Record<"name" | "brand" | "baseLabel" | "baseGrams" | "kcal" | "protein" | "fat" | "carbs", string>;

export function FoodForm({
  apiFetch,
  initialName = "",
  food,
  onSaved,
  onCancel,
  onDeleted,
  barcode = null,
}: Pick<FeatureScreenProps, "apiFetch"> & {
  initialName?: string;
  food?: Food;
  onSaved(food: Food): void;
  onCancel(): void;
  onDeleted?(): void;
  /** 新しく登録するときに結びつけるバーコード */
  barcode?: string | null;
}) {
  const [draft, setDraft] = useState<Draft>(() => ({
    name: food?.name ?? initialName,
    brand: food?.brand ?? "",
    baseLabel: food?.baseLabel ?? "1食",
    baseGrams: food?.baseGrams?.toString() ?? "",
    kcal: food?.kcal.toString() ?? "",
    protein: food?.protein.toString() ?? "",
    fat: food?.fat.toString() ?? "",
    carbs: food?.carbs.toString() ?? "",
  }));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (key: keyof Draft) => (e: { target: { value: string } }) => setDraft((d) => ({ ...d, [key]: e.target.value }));

  const save = async () => {
    setBusy(true);
    try {
      const response = await apiFetch(food ? `/foods/${food.id}` : "/foods", {
        method: food ? "PATCH" : "POST",
        body: JSON.stringify({
          name: draft.name,
          brand: draft.brand,
          baseLabel: draft.baseLabel,
          baseGrams: draft.baseGrams.trim() === "" ? null : Number(draft.baseGrams),
          kcal: Number(draft.kcal),
          protein: Number(draft.protein),
          fat: Number(draft.fat),
          carbs: Number(draft.carbs),
          ...(food ? {} : { barcode }),
        }),
      });
      onSaved((await response.json()) as Food);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const filled = draft.name.trim() && FIELDS.every((f) => draft[f.key].trim() !== "");
  return (
    <section className="panel meal-form">
      <h2 className="meal-label">{food ? "マイメニューを直す" : "マイメニューを登録(手入力)"}</h2>
      <p className="note">登録した食品は、家族みんなの検索に出ます。{barcode && `バーコード ${barcode} も結びつけます。`}</p>
      <label className="meal-field">
        <span>名前</span>
        <input type="text" value={draft.name} onChange={set("name")} maxLength={60} />
      </label>
      <label className="meal-field">
        <span>ブランド・お店(任意)</span>
        <input type="text" value={draft.brand} onChange={set("brand")} maxLength={40} />
      </label>
      <div className="meal-field-row">
        <label className="meal-field">
          <span>基準量</span>
          <input type="text" value={draft.baseLabel} onChange={set("baseLabel")} maxLength={20} placeholder="1食" />
        </label>
        <label className="meal-field">
          <span>そのグラム数(任意)</span>
          <span className="meal-field__unit">
            <input type="number" inputMode="decimal" value={draft.baseGrams} onChange={set("baseGrams")} />g
          </span>
        </label>
      </div>
      <p className="note">下の値は、基準量あたりの値です。</p>
      <div className="meal-field-grid">
        {FIELDS.map((f) => (
          <label key={f.key} className="meal-field">
            <span>{f.label}</span>
            <span className="meal-field__unit">
              <input type="number" inputMode="decimal" value={draft[f.key]} onChange={set(f.key)} />
              {f.unit}
            </span>
          </label>
        ))}
      </div>
      {error && <p className="message message--error">{error}</p>}
      <div className="buttons">
        <button type="button" disabled={busy || !filled} onClick={() => void save()}>
          {food ? "保存" : "登録して選ぶ"}
        </button>
        <button type="button" className="button--secondary" onClick={onCancel}>
          やめる
        </button>
        {food && onDeleted && (
          <button
            type="button"
            className="button--secondary meal-danger"
            disabled={busy}
            onClick={async () => {
              if (!window.confirm(`「${food.name}」をマイメニューから消しますか?(これまでの記録は残ります)`)) return;
              setBusy(true);
              try {
                await apiFetch(`/foods/${food.id}`, { method: "DELETE" });
                onDeleted();
              } catch (e) {
                setError(errorText(e));
                setBusy(false);
              }
            }}
          >
            削除する
          </button>
        )}
      </div>
    </section>
  );
}
