/**
 * 目標の設定(/<機能ID>/goal/?person=。13-5 の自由に設定するモード)。
 * 体重 × 倍率でタンパク質を入れる(既定 2 倍)、残りのカロリーを炭水化物にする、の手助けを付ける。
 * プロモード(テンプレート)と、脂質の下限の提案は、相談のうえで後の手順で足す(13-10)。
 * 保存した目標は、今日から有効(過去の日は、その日に有効だった目標で判定する)。
 */
import { useEffect, useState } from "react";
import { navigate, useBackLink, type FeatureScreenProps } from "../../../core/web/feature-api";
import { carbsFromRemainder, DEFAULT_PROTEIN_PER_KG, macroKcal, pfcBalance, PROTEIN_PER_KG_CHOICES, proteinFromWeight } from "../shared/nutrition";
import type { Goal } from "../shared/types";
import { errorText, kcal, queryId, queryParam } from "./format";

type Draft = Record<"weight" | "bodyFatTarget" | "kcal" | "protein" | "fat" | "carbs", string>;

const toNumber = (text: string) => (text.trim() === "" ? null : Number(text));

export function GoalEditor({ apiFetch, featureId }: Pick<FeatureScreenProps, "apiFetch"> & { featureId: string }) {
  const personId = queryId("person");
  const backParam = queryParam("back");
  const back = backParam && backParam.startsWith(`/${featureId}/`) ? backParam : `/${featureId}/`;
  useBackLink({ href: back });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [perKg, setPerKg] = useState(DEFAULT_PROTEIN_PER_KG);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!personId) return;
    void (async () => {
      try {
        const response = await apiFetch(`/goal?person=${personId}`);
        const { goal } = (await response.json()) as { goal: Goal | null };
        const s = (v: number | null | undefined) => (v === null || v === undefined ? "" : String(v));
        setDraft({
          weight: s(goal?.weight),
          bodyFatTarget: s(goal?.bodyFatTarget),
          kcal: s(goal?.kcal),
          protein: s(goal?.protein),
          fat: s(goal?.fat),
          carbs: s(goal?.carbs),
        });
        if (goal?.proteinPerKg) setPerKg(goal.proteinPerKg);
      } catch (e) {
        setError(errorText(e));
      }
    })();
  }, [apiFetch, personId]);

  if (!personId) return <p className="message message--error">開き方が正しくありません。</p>;
  if (!draft) return error ? <p className="message message--error">{error}</p> : <p className="message">読み込み中…</p>;

  const set = (key: keyof Draft) => (e: { target: { value: string } }) => setDraft((d) => (d ? { ...d, [key]: e.target.value } : d));
  const weight = toNumber(draft.weight);
  const p = toNumber(draft.protein) ?? 0;
  const f = toNumber(draft.fat) ?? 0;
  const c = toNumber(draft.carbs) ?? 0;
  const target = toNumber(draft.kcal);
  const pfcKcal = macroKcal({ protein: p, fat: f, carbs: c });
  const balance = pfcBalance({ protein: p, fat: f, carbs: c });

  const save = async () => {
    setBusy(true);
    try {
      await apiFetch("/goal", {
        method: "PUT",
        body: JSON.stringify({
          personId,
          weight,
          bodyFatTarget: toNumber(draft.bodyFatTarget),
          proteinPerKg: perKg,
          kcal: target,
          protein: p,
          fat: f,
          carbs: c,
        }),
      });
      navigate(back);
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };

  return (
    <div className="meal-screen">
      <button type="button" className="button--secondary button--small meal-back" onClick={() => navigate(back)}>
        ‹ もどる
      </button>
      <section className="panel meal-form">
        <h2 className="meal-label">目標(自由に設定)</h2>
        <p className="note">保存すると、今日から有効になります。過去の日は、その日に有効だった目標で判定します。</p>
        <div className="meal-field-row">
          <label className="meal-field">
            <span>体重</span>
            <span className="meal-field__unit">
              <input type="number" inputMode="decimal" value={draft.weight} onChange={set("weight")} />
              kg
            </span>
          </label>
          <label className="meal-field">
            <span>目標体脂肪率</span>
            <span className="meal-field__unit">
              <input type="number" inputMode="decimal" value={draft.bodyFatTarget} onChange={set("bodyFatTarget")} />%
            </span>
          </label>
        </div>
        <label className="meal-field">
          <span>基準摂取カロリー</span>
          <span className="meal-field__unit">
            <input type="number" inputMode="decimal" value={draft.kcal} onChange={set("kcal")} />
            kcal
          </span>
        </label>

        <h3 className="meal-label">PFC</h3>
        <div className="meal-field-row">
          <label className="meal-field">
            <span>タンパク質の倍率(体重あたり)</span>
            <select value={perKg} onChange={(e) => setPerKg(Number(e.target.value))}>
              {[...new Set([...PROTEIN_PER_KG_CHOICES, perKg])].map((v) => (
                <option key={v} value={v}>
                  {v} 倍
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="button--secondary button--small meal-form__assist"
            disabled={!weight}
            onClick={() => weight && setDraft({ ...draft, protein: String(proteinFromWeight(weight, perKg)) })}
          >
            体重 × 倍率を P に入れる
          </button>
        </div>
        <div className="meal-field-grid">
          {(
            [
              ["protein", "タンパク質(P)"],
              ["fat", "脂質(F)"],
              ["carbs", "炭水化物(C)"],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="meal-field">
              <span>{label}</span>
              <span className="meal-field__unit">
                <input type="number" inputMode="decimal" value={draft[key]} onChange={set(key)} />g
              </span>
            </label>
          ))}
        </div>
        <div className="buttons">
          <button
            type="button"
            className="button--secondary button--small"
            disabled={!target}
            onClick={() => target && setDraft({ ...draft, carbs: String(carbsFromRemainder(target, p, f)) })}
          >
            残りのカロリーを C に入れる
          </button>
        </div>
        <p className="note">
          PFC から計算したカロリー: {kcal(pfcKcal)} kcal
          {target ? `(基準摂取カロリーとの差 ${pfcKcal - target >= 0 ? "+" : "−"}${kcal(Math.abs(pfcKcal - target))} kcal)` : ""}
          {balance && ` ・ P ${Math.round(balance.protein)}% F ${Math.round(balance.fat)}% C ${Math.round(balance.carbs)}%`}
        </p>
        {error && <p className="message message--error">{error}</p>}
        <div className="buttons">
          <button type="button" disabled={busy || !target} onClick={() => void save()}>
            保存
          </button>
        </div>
      </section>
    </div>
  );
}
