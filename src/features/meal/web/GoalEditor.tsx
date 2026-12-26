/**
 * 目標の設定(/<機能ID>/goal/?person=。13-5)。
 * - 自由に設定: 体重 × 倍率でタンパク質を入れる(既定 2 倍)、残りのカロリーを炭水化物にする、の手助けを付ける。
 * - テンプレート(手順6。2026-12-26 に「プロモード」から名前を変えた): テンプレート(減量・ゆるめの減量・維持)を選び、カロリーを入れると P・F・C が決まる。
 * - 維持モード・ダイエットモード(2026-12-26。共通の目標だけ): GoalModes.tsx。カロリーは自動で、PFC は決め方から出す。
 * - 脂質がカロリーの 20% を下回ると注意を出す(保存はできる。基準は shared/goal.ts)。
 * - 体重は「今の体重」。体重の記録があれば、いちばん新しい値を自動で入れる(ユーザー決定 2026-12-05)。
 * 保存した目標は、今日から有効(過去の日は、その日に有効だった目標で判定する)。
 * 第二段階(ユーザー決定 2026-12-08):
 * - 上の「共通・日〜土」で曜日別の目標を切り替える。自分の値を持つ曜日に印。曜日ごとに「共通に戻す」。
 * - 共通の目標に、目標体重(体重予測に使う)。基礎代謝の計算に使う体のデータ(性別・生年月日・身長・式)も、ここで入れる。
 */
import { useEffect, useState } from "react";
import { navigate, useBackLink, type FeatureScreenProps } from "../../../core/web/feature-api";
import { carbsFromRemainder, DEFAULT_PROTEIN_PER_KG, macroKcal, pfcBalance, PROTEIN_PER_KG_MAX, PROTEIN_PER_KG_MIN, proteinFromWeight } from "../shared/nutrition";
import {
  applyTemplate,
  FAT_MAX_PERCENT,
  FAT_MIN_PERCENT,
  FAT_SOURCE,
  FAT_SOURCE_URL,
  GOAL_TEMPLATES,
  goalTemplate,
  isFatBelowMin,
  templateNeedsWeight,
  templateRule,
  WHO_RANGES,
  WHO_SOURCE_URL,
  type GoalTemplateId,
} from "../shared/goal";
import { WEEKDAY_LABELS } from "../shared/plan";
import { applyPfcRule, DEFAULT_PFC_RULES, isPfcRule, ruleNeedsWeight, ruleText, type PfcRule } from "../shared/goal-modes";
import { addDays } from "../shared/analysis";
import type { BodyProfile, EnergyState, Goal, GoalMode, WeightRecord } from "../shared/types";
import { BodyEditor } from "./BodyEditor";
import { errorText, grams, kcal, queryId, queryParam, todayJst } from "./format";
import { DietInfo, dietPlanOf, maintainKcalOf, MaintainInfo, PfcRuleEditor } from "./GoalModes";

type Draft = Record<"weight" | "bodyFatTarget" | "targetWeight" | "kcal" | "protein" | "fat" | "carbs", string>;

interface GoalResponse {
  goal: Goal | null;
  weekdays: (Goal | null)[];
  latestWeight: WeightRecord | null;
  body: BodyProfile | null;
}

const s = (v: number | null | undefined) => (v === null || v === undefined ? "" : String(v));

const toNumber = (text: string) => (text.trim() === "" ? null : Number(text));

export function GoalEditor({ apiFetch, featureId }: Pick<FeatureScreenProps, "apiFetch"> & { featureId: string }) {
  const personId = queryId("person");
  const backParam = queryParam("back");
  const back = backParam && backParam.startsWith(`/${featureId}/`) ? backParam : `/${featureId}/`;
  useBackLink({ href: back });
  const [draft, setDraft] = useState<Draft | null>(null);
  /** タンパク質の倍率(自由に設定。数字で入れる) */
  const [perKgText, setPerKgText] = useState(String(DEFAULT_PROTEIN_PER_KG));
  const [mode, setMode] = useState<GoalMode>("free");
  const [template, setTemplate] = useState<GoalTemplateId>("cut");
  const [latest, setLatest] = useState<WeightRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [data, setData] = useState<GoalResponse | null>(null);
  /** -1 = 共通、0〜6 = 曜日別 */
  const [weekday, setWeekday] = useState(-1);
  const [notice, setNotice] = useState<string | null>(null);
  // 維持・ダイエットモード(2026-12-26)
  const today = todayJst();
  const [rule, setRule] = useState<PfcRule>(DEFAULT_PFC_RULES.maintain);
  const [targetDate, setTargetDate] = useState(() => addDays(today, 90));
  const [energy, setEnergy] = useState<EnergyState | null>(null);

  /** 共通か曜日の目標を、入力欄に入れる(曜日に自分の値が無ければ、共通の値から始める) */
  const fill = (res: GoalResponse, day: number) => {
    const goal = (day >= 0 ? res.weekdays[day] : null) ?? res.goal;
    // 曜日別には、維持・ダイエットモードは無い(共通が維持・ダイエットなら、その保存した値から自由に設定で始める)
    const saved = goal?.mode ?? "free";
    setMode(day >= 0 && (saved === "maintain" || saved === "diet") ? "free" : saved);
    if (goal?.pfcRule) setRule(goal.pfcRule);
    else if (saved === "diet" || saved === "maintain") setRule(DEFAULT_PFC_RULES[saved]);
    if (goal?.targetDate) setTargetDate(goal.targetDate);
    if (goal?.template) setTemplate(goal.template);
    if (goal?.proteinPerKg) setPerKgText(String(goal.proteinPerKg));
    setDraft({
      // 体重の記録があれば、いちばん新しい値(無ければ前に保存した体重)
      weight: s(res.latestWeight?.kg ?? goal?.weight),
      bodyFatTarget: s(res.goal?.bodyFatTarget),
      targetWeight: s(res.goal?.targetWeight),
      kcal: s(goal?.kcal),
      protein: s(goal?.protein),
      fat: s(goal?.fat),
      carbs: s(goal?.carbs),
    });
  };

  const load = async (day: number) => {
    try {
      const response = await apiFetch(`/goal?person=${personId}`);
      const res = (await response.json()) as GoalResponse;
      setData(res);
      setLatest(res.latestWeight);
      fill(res, day);
    } catch (e) {
      setError(errorText(e));
    }
  };

  // 維持・ダイエットモードの計算に使う、今日の消費の推定と維持カロリー
  useEffect(() => {
    if (!personId) return;
    let cancelled = false;
    void (async () => {
      try {
        const response = await apiFetch(`/energy?person=${personId}&date=${today}`);
        if (!cancelled) setEnergy((await response.json()) as EnergyState);
      } catch {
        // 読めなければ、維持・ダイエットモードは「出せません」と出す
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [apiFetch, personId, today]);

  useEffect(() => {
    if (!personId) return;
    void load(-1);
    // 最初の1回だけ読む(曜日の切り替えは、読み込んだ内容から入れ直す)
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

  const fatLow = target !== null && target > 0 && isFatBelowMin(f, target);
  const chosen = goalTemplate(template);
  const proReady = !!target && (!!weight || !templateNeedsWeight(chosen));
  const proResult = mode === "pro" && proReady ? applyTemplate(chosen, target, weight) : null;
  const perKg = toNumber(perKgText);
  const perKgValid = perKg !== null && Number.isFinite(perKg) && perKg >= PROTEIN_PER_KG_MIN && perKg <= PROTEIN_PER_KG_MAX;

  // 維持・ダイエットモード: カロリーは自動、PFC は決め方から
  const dynamic = mode === "maintain" || mode === "diet";
  const plan = dietPlanOf(energy, { today, targetDate, weight, targetWeight: toNumber(draft.targetWeight) });
  const dynamicKcal = mode === "maintain" ? maintainKcalOf(energy) : mode === "diet" && plan.status === "ok" ? plan.kcal : null;
  const ruleReady = isPfcRule(rule) && (!ruleNeedsWeight(rule) || !!weight);
  const dynamicPfc = dynamic && dynamicKcal !== null && dynamicKcal > 0 && ruleReady ? applyPfcRule(rule, dynamicKcal, weight) : null;
  const canSave = dynamic ? !!dynamicPfc : !!target;

  /** プロモード: テンプレートとカロリー・体重から P・F・C を入れる */
  const applyPro = (next: { template?: GoalTemplateId; kcal?: string; weight?: string }) => {
    const t = goalTemplate(next.template ?? template);
    const k = toNumber(next.kcal ?? draft.kcal);
    const w = toNumber(next.weight ?? draft.weight);
    const updated = { ...draft, ...(next.kcal !== undefined ? { kcal: next.kcal } : {}), ...(next.weight !== undefined ? { weight: next.weight } : {}) };
    if (k && (w || !templateNeedsWeight(t))) {
      const r = applyTemplate(t, k, w);
      setDraft({ ...updated, protein: String(r.protein), fat: String(r.fat), carbs: String(r.carbs) });
    } else setDraft(updated);
    if (next.template) setTemplate(next.template);
    if (t.proteinPerKg !== null) setPerKgText(String(t.proteinPerKg));
  };

  const ownWeekday = weekday >= 0 && !!data?.weekdays[weekday];
  const selectDay = (day: number) => {
    setWeekday(day);
    setNotice(null);
    if (data) fill(data, day);
  };
  const resetWeekday = async () => {
    if (weekday < 0 || !window.confirm(`${WEEKDAY_LABELS[weekday]}曜日の目標を、共通の目標に戻しますか?(今日から)`)) return;
    setBusy(true);
    try {
      await apiFetch(`/goal/weekday/${weekday}?person=${personId}`, { method: "DELETE" });
      await load(weekday);
      setNotice(`${WEEKDAY_LABELS[weekday]}曜日は、共通の目標に戻しました。`);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    setBusy(true);
    try {
      await apiFetch("/goal", {
        method: "PUT",
        body: JSON.stringify({
          personId,
          weekday,
          targetWeight: weekday === -1 ? toNumber(draft.targetWeight) : null,
          mode,
          template: mode === "pro" ? template : null,
          weight,
          bodyFatTarget: weekday === -1 ? toNumber(draft.bodyFatTarget) : (data?.goal?.bodyFatTarget ?? null),
          proteinPerKg: mode === "pro" ? chosen.proteinPerKg : mode === "free" && perKgValid ? perKg : null,
          // 維持モードのカロリーは、今日の値(日ごとの推定が出せない日に使う)
          ...(dynamic && dynamicPfc
            ? { kcal: dynamicKcal, protein: dynamicPfc.protein, fat: dynamicPfc.fat, carbs: dynamicPfc.carbs, pfcRule: rule, targetDate: mode === "diet" ? targetDate : null }
            : { kcal: target, protein: p, fat: f, carbs: c }),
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
      <section className="panel meal-form">
        <h2 className="meal-label">目標</h2>
        <div className="meal-weekdays" role="tablist" aria-label="共通と曜日別">
          {[-1, 0, 1, 2, 3, 4, 5, 6].map((day) => {
            const own = day >= 0 && !!data?.weekdays[day];
            return (
              <button
                key={day}
                type="button"
                role="tab"
                aria-selected={weekday === day}
                className={weekday === day ? "meal-weekdays__item meal-weekdays__item--on" : "meal-weekdays__item"}
                onClick={() => selectDay(day)}
              >
                {day === -1 ? "共通" : WEEKDAY_LABELS[day]}
                {own && <span className="meal-weekdays__dot" aria-label="(この曜日だけの目標あり)" />}
              </button>
            );
          })}
        </div>
        {weekday >= 0 && (
          <div className="meal-weekday-note">
            <p className="note">
              {ownWeekday
                ? `${WEEKDAY_LABELS[weekday]}曜日だけの目標です。`
                : `${WEEKDAY_LABELS[weekday]}曜日は、共通の目標と同じです。直して保存すると、${WEEKDAY_LABELS[weekday]}曜日だけの目標になります。`}
            </p>
            {ownWeekday && (
              <button type="button" className="button--secondary button--small" disabled={busy} onClick={() => void resetWeekday()}>
                共通に戻す
              </button>
            )}
          </div>
        )}
        {notice && (
          <p className="message" role="status">
            {notice}
          </p>
        )}
        <div className="meal-segment" role="tablist" aria-label="設定のしかた">
          {(
            [
              ["free", "自由に設定"],
              ["pro", "テンプレート"],
              ["maintain", "維持"],
              ["diet", "ダイエット"],
            ] as const
          )
            .filter(([id]) => weekday === -1 || id === "free" || id === "pro")
            .map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={mode === id}
              className={mode === id ? "meal-segment__item meal-segment__item--on" : "meal-segment__item"}
              onClick={() => {
                setMode(id);
                if (id === "pro") applyPro({});
                // 維持・ダイエットに切り替えたら、保存してある決め方が無ければ、そのモードの初めの値
                if ((id === "maintain" || id === "diet") && !(data?.goal?.mode === id && data.goal.pfcRule)) setRule(DEFAULT_PFC_RULES[id]);
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <p className="note">保存すると、今日から有効になります。過去の日は、その日に有効だった目標で判定します。</p>
        <div className="meal-field-row">
          <label className="meal-field">
            <span>体重</span>
            <span className="meal-field__unit">
              <input
                type="number"
                inputMode="decimal"
                value={draft.weight}
                onChange={(e) => (mode === "pro" ? applyPro({ weight: e.target.value }) : set("weight")(e))}
              />
              kg
            </span>
            {latest && <span className="meal-field__hint">記録 {Number(latest.date.slice(5, 7))}/{Number(latest.date.slice(8, 10))} の {latest.kg} kg</span>}
          </label>
          {weekday === -1 && (
            <label className="meal-field">
              <span>目標体重</span>
              <span className="meal-field__unit">
                <input type="number" inputMode="decimal" value={draft.targetWeight} onChange={set("targetWeight")} />
                kg
              </span>
              <span className="meal-field__hint">体重予測で、届く時期の目安を出します</span>
            </label>
          )}
        </div>
        {weekday === -1 && (
          <label className="meal-field">
            <span>目標体脂肪率</span>
            <span className="meal-field__unit">
              <input type="number" inputMode="decimal" value={draft.bodyFatTarget} onChange={set("bodyFatTarget")} />%
            </span>
          </label>
        )}
        {mode === "maintain" && <MaintainInfo energy={energy} />}
        {mode === "diet" && <DietInfo energy={energy} today={today} targetDate={targetDate} onTargetDate={setTargetDate} plan={plan} />}
        {dynamic && (
          <>
            <h3 className="meal-label">PFC の決め方</h3>
            <PfcRuleEditor rule={rule} weight={weight} onChange={setRule} />
            {dynamicPfc ? (
              <p className="meal-goal-mode__result">
                {mode === "maintain" ? "今日の目標" : "1日の目標"}: {kcal(dynamicKcal ?? 0)} kcal ・ P {grams(dynamicPfc.protein)}g ・ F {grams(dynamicPfc.fat)}g ・ C{" "}
                {grams(dynamicPfc.carbs)}g({ruleText(rule)})
              </p>
            ) : null}
            {dynamicPfc && dynamicPfc.shortKcal > 0 && (
              <p className="message message--error">たんぱく質と脂質だけでカロリーを {kcal(dynamicPfc.shortKcal)} kcal 超えます。決め方を見直してください。</p>
            )}
            {dynamicPfc && dynamicKcal !== null && isFatBelowMin(dynamicPfc.fat, dynamicKcal) && (
              <p className="meal-warning" role="status">
                脂質がカロリーの {FAT_MIN_PERCENT}% を下回っています({FAT_SOURCE}の目標量は {FAT_MIN_PERCENT}〜{FAT_MAX_PERCENT}%)。このままでも保存できます。
              </p>
            )}
          </>
        )}
        {!dynamic && (
        <label className="meal-field">
          <span>基準摂取カロリー</span>
          <span className="meal-field__unit">
            <input
              type="number"
              inputMode="decimal"
              value={draft.kcal}
              onChange={(e) => (mode === "pro" ? applyPro({ kcal: e.target.value }) : set("kcal")(e))}
            />
            kcal
          </span>
        </label>
        )}

        {mode === "pro" && (
          <>
            <h3 className="meal-label">テンプレート</h3>
            <div className="meal-templates" role="radiogroup" aria-label="テンプレート">
              {GOAL_TEMPLATES.map((t) => (
                <label key={t.id} className={template === t.id ? "meal-template meal-template--on" : "meal-template"}>
                  <input type="radio" name="goal-template" checked={template === t.id} onChange={() => applyPro({ template: t.id })} />
                  <span className="meal-template__name">{t.label}</span>
                  <span className="meal-template__rule">{templateRule(t)}</span>
                </label>
              ))}
            </div>
            {chosen.id === "who" && (
              <p className="note">
                WHO/FAO の目標の範囲(カロリーに占める割合): たんぱく質 {WHO_RANGES.protein}・脂質 {WHO_RANGES.fat}・炭水化物 {WHO_RANGES.carbs}
                。その中の値にしています。集団の平均としての目標なので、体重あたりのタンパク質はほかのテンプレートより少なめです(
                <a href={WHO_SOURCE_URL} target="_blank" rel="noreferrer">
                  出典
                </a>
                )。
              </p>
            )}
            {!proReady ? (
              <p className="note">
                {templateNeedsWeight(chosen) ? "体重と基準摂取カロリーを入れると、P・F・C が決まります。" : "基準摂取カロリーを入れると、P・F・C が決まります。"}
              </p>
            ) : (
              proResult &&
              proResult.shortKcal > 0 && (
                <p className="message message--error">
                  タンパク質と脂質だけでカロリーを {kcal(proResult.shortKcal)} kcal 超えます。基準摂取カロリーを見直してください。
                </p>
              )
            )}
            <p className="note">P・F・C は、下で個別に直すこともできます。</p>
          </>
        )}

        {!dynamic && (
          <>
        <h3 className="meal-label">PFC</h3>
        {mode === "free" && (
          <div className="meal-field-row">
            <label className="meal-field">
              <span>タンパク質の倍率(体重あたり)</span>
              <span className="meal-field__unit">
                <input
                  type="number"
                  inputMode="decimal"
                  step="0.1"
                  min={PROTEIN_PER_KG_MIN}
                  max={PROTEIN_PER_KG_MAX}
                  value={perKgText}
                  aria-invalid={!perKgValid}
                  onChange={(e) => setPerKgText(e.target.value)}
                />
                倍
              </span>
              {!perKgValid && (
                <small className="meal-field__error">
                  {PROTEIN_PER_KG_MIN}〜{PROTEIN_PER_KG_MAX} の数で入れてください
                </small>
              )}
            </label>
            <button
              type="button"
              className="button--secondary button--small meal-form__assist"
              disabled={!weight || !perKgValid}
              onClick={() => weight && perKg !== null && perKgValid && setDraft({ ...draft, protein: String(proteinFromWeight(weight, perKg)) })}
            >
              体重 × 倍率を P に入れる
            </button>
          </div>
        )}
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
        {mode === "free" && (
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
        )}
        <p className="note">
          PFC から計算したカロリー: {kcal(pfcKcal)} kcal
          {target ? `(基準摂取カロリーとの差 ${pfcKcal - target >= 0 ? "+" : "−"}${kcal(Math.abs(pfcKcal - target))} kcal)` : ""}
          {balance && ` ・ P ${Math.round(balance.protein)}% F ${Math.round(balance.fat)}% C ${Math.round(balance.carbs)}%`}
        </p>
        {fatLow && (
          <p className="meal-warning" role="status">
            脂質が基準摂取カロリーの {FAT_MIN_PERCENT}% を下回っています。{FAT_SOURCE}では、脂質の目標量は {FAT_MIN_PERCENT}〜{FAT_MAX_PERCENT}%(エネルギー比)です(
            <a href={FAT_SOURCE_URL} target="_blank" rel="noopener noreferrer">
              厚生労働省
            </a>
            )。このままでも保存できます。
          </p>
        )}
          </>
        )}
        {error && <p className="message message--error">{error}</p>}
        <div className="buttons">
          <button type="button" disabled={busy || !canSave} onClick={() => void save()}>
            {weekday === -1 ? "保存" : `${WEEKDAY_LABELS[weekday]}曜日の目標として保存`}
          </button>
        </div>
      </section>
      {weekday === -1 && data?.body && <BodyEditor apiFetch={apiFetch} personId={personId} initial={data.body} />}
    </div>
  );
}
