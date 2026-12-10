/**
 * 食品の手入力(マイメニュー。家族で共有の食品のデータに登録する)。栄養値は「基準量」(例: 1食、100g)あたり。
 * 直すときは onDeleted を渡すと「削除する」も出す(過去の記録は残る)。
 * off を渡すと、Open Food Facts の商品の値を確かめて登録する画面になる(preset に OFF の値を入れておく。13-14)。
 */
import { useState } from "react";
import type { FeatureScreenProps } from "../../../core/web/feature-api";
import type { Food } from "../shared/types";
import { errorText } from "./format";
import { OffSourceLine, SourceNote } from "./SourceNote";

const FIELDS = [
  { key: "kcal", label: "カロリー", unit: "kcal" },
  { key: "protein", label: "タンパク質", unit: "g" },
  { key: "fat", label: "脂質", unit: "g" },
  { key: "carbs", label: "炭水化物", unit: "g" },
] as const;

type Draft = Record<"name" | "brand" | "baseLabel" | "baseGrams" | "kcal" | "protein" | "fat" | "carbs", string>;

/** 入力欄の初めの値(数値は、分からなければ null で空欄にする) */
export interface FoodPreset {
  name: string;
  brand: string | null;
  baseLabel: string;
  baseGrams: number | null;
  kcal: number | null;
  protein: number | null;
  fat: number | null;
  carbs: number | null;
}

const text = (value: number | null | undefined) => (value === null || value === undefined ? "" : String(value));

export function FoodForm({
  apiFetch,
  initialName = "",
  food,
  onSaved,
  onCancel,
  onDeleted,
  barcode = null,
  preset,
  off,
  saveLabel,
}: Pick<FeatureScreenProps, "apiFetch"> & {
  initialName?: string;
  food?: Food;
  /** 登録・保存のあと。Promise を返せば、終わるまでボタンを押せないままにする */
  onSaved(food: Food): void | Promise<void>;
  onCancel(): void;
  onDeleted?(): void;
  /** 新しく登録するときに結びつけるバーコード */
  barcode?: string | null;
  preset?: FoodPreset;
  /** Open Food Facts の商品を登録するとき(バーコードと商品ページ) */
  off?: { code: string; url: string };
  /** 新しく登録するときのボタンの文言(既定は「登録して選ぶ」) */
  saveLabel?: string;
}) {
  const [draft, setDraft] = useState<Draft>(() => {
    const from = food ?? preset;
    return {
      name: from?.name ?? initialName,
      brand: from?.brand ?? "",
      baseLabel: from?.baseLabel ?? "1食",
      baseGrams: text(from?.baseGrams),
      kcal: text(from?.kcal),
      protein: text(from?.protein),
      fat: text(from?.fat),
      carbs: text(from?.carbs),
    };
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (key: keyof Draft) => (e: { target: { value: string } }) => setDraft((d) => ({ ...d, [key]: e.target.value }));

  const save = async () => {
    setBusy(true);
    try {
      const response = await apiFetch(food ? `/foods/${food.id}` : off ? "/foods/off" : "/foods", {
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
          ...(food ? {} : off ? { code: off.code } : { barcode }),
        }),
      });
      await onSaved((await response.json()) as Food);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const filled = draft.name.trim() && FIELDS.every((f) => draft[f.key].trim() !== "");
  return (
    <section className="panel meal-form">
      <h2 className="meal-label">
        {food ? (food.kind === "off" ? "登録した商品を直す" : "マイメニューを直す") : off ? "Open Food Facts の値を確かめて登録" : "マイメニューを登録(手入力)"}
      </h2>
      {off ? (
        <>
          <p className="note">
            Open Food Facts の値は、だれでも編集できるデータで、正確とは限りません。パッケージの栄養成分表示と見比べて、違えば直してから登録してください(空欄は
            Open Food Facts に値が無い項目です)。登録した商品は家族みんなの検索に出て、次からはバーコード {off.code} ですぐ出ます。
          </p>
          <OffSourceLine url={off.url} />
        </>
      ) : (
        <p className="note">登録した食品は、家族みんなの検索に出ます。{barcode && `バーコード ${barcode} も結びつけます。`}</p>
      )}
      {food?.kind === "off" && <SourceNote food={food} />}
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
          {food ? "保存" : (saveLabel ?? "登録して選ぶ")}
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
