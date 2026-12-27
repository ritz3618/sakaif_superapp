/**
 * 目標の画面の、維持モードとダイエットモードの部分(2026-12-26 ユーザー指定。計算は ../shared/goal-modes.ts)。
 * - 維持モード: 毎日、その日の消費の推定が目標になる。ここでは今日の値を見せる。
 * - ダイエットモード: 目標体重と日付から、1日の目標を逆算する(保存したときの値。体重が変わったら、ここで計算し直す)。
 * どちらも PFC は「たんぱく質と脂質を、カロリーの % か体重1kgあたりの g で。炭水化物は残り」。
 */
import { dietPlan, PFC_LIMITS, ruleNeedsWeight, type DietPlan, type PfcBy, type PfcPart, type PfcRule } from "../shared/goal-modes";
import type { EnergyState } from "../shared/types";
import { kcal } from "./format";

/** 維持カロリーの出どころ(ダイエットモードの基準と、維持モードで推定が出せないときの代わり) */
export function maintenanceOf(energy: EnergyState | null): { kcal: number; label: string } | null {
  if (!energy) return null;
  if (energy.measured.status === "ok") return { kcal: energy.measured.kcal, label: "推定維持カロリー(記録から。運動込みの4週の平均)" };
  if (energy.maintenance !== null) return { kcal: energy.maintenance, label: "標準的な維持カロリー(基礎代謝 × 活動レベル)" };
  return null;
}

/** 維持モードの今日の目標カロリー(その日の消費の推定。出せなければ標準的な維持カロリー) */
export function maintainKcalOf(energy: EnergyState | null): number | null {
  return energy?.dayEstimate?.kcal ?? energy?.maintenance ?? null;
}

export function MaintainInfo({ energy }: { energy: EnergyState | null }) {
  if (!energy) return <p className="note">今日の消費の推定を読み込み中…</p>;
  const day = energy.dayEstimate;
  return (
    <div className="meal-goal-mode">
      <p className="note">
        毎日、その日の消費の推定がその日の目標カロリーになります。歩数が多い日や筋トレした日は、その分だけ目標が上がります(今日の分は、歩数が届くたびに上がります)。
      </p>
      {day ? (
        <p className="meal-goal-mode__formula">
          今日: 運動しない日の維持 {kcal(day.base)} + 歩行 {kcal(day.walking)} + 筋トレ {kcal(day.exercise)} = <strong>{kcal(day.kcal)} kcal</strong>
        </p>
      ) : energy.maintenance !== null ? (
        <p className="meal-goal-mode__formula">
          記録がまだ少ないので、標準的な維持カロリー <strong>{kcal(energy.maintenance)} kcal</strong> を目標にします(記録が4週の中で14日分たまると、日ごとの推定に変わります)。
        </p>
      ) : (
        <p className="message message--error">消費の推定が出せません。下の「体のデータ」(性別・生年月日・身長)と体重を入れてください。</p>
      )}
    </div>
  );
}

export function DietInfo({
  energy,
  today,
  targetDate,
  onTargetDate,
  plan,
}: {
  energy: EnergyState | null;
  today: string;
  targetDate: string;
  onTargetDate(date: string): void;
  plan: DietPlan;
}) {
  const base = maintenanceOf(energy);
  const bmr = energy?.bmr.kcal ?? null;
  return (
    <div className="meal-goal-mode">
      <label className="meal-field">
        <span>いつまでに(目標の日)</span>
        <input type="date" min={today} value={targetDate} onChange={(e) => onTargetDate(e.target.value)} />
      </label>
      {base && <p className="note">基準: {base.label} {kcal(base.kcal)} kcal</p>}
      {plan.status === "ok" ? (
        <>
          <p className="meal-goal-mode__formula">
            {kcal(base?.kcal ?? 0)} {plan.deficit >= 0 ? "−" : "+"} {kcal(Math.abs(plan.deficit))}(1日あたり。あと{plan.days}日) = <strong>{kcal(plan.kcal)} kcal</strong>
          </p>
          <p className="note">
            体重の変化は 1週あたり {plan.kgPerWeek > 0 ? "+" : ""}
            {plan.kgPerWeek.toFixed(2)} kg のペースです。体重 1kg = 7,200 kcal として計算しています(体重予測と同じ)。保存したときの値で固定し、毎日は変えません。体重が変わったら、ここを開いて保存し直すと計算し直します。
          </p>
          {bmr !== null && plan.kcal < bmr && (
            <p className="meal-warning" role="status">
              目標が推定基礎代謝({kcal(bmr)} kcal)を下回っています。期間を延ばすか、目標体重を見直すことを考えてください。
            </p>
          )}
        </>
      ) : (
        <p className="note">
          {plan.status === "no_weight"
            ? "体重と目標体重を入れると、1日の目標が決まります。"
            : plan.status === "past_date"
              ? "目標の日は、明日以降の日を入れてください。"
              : "維持カロリーが出せません。下の「体のデータ」(性別・生年月日・身長)を入れるか、記録を続けてください。"}
        </p>
      )}
    </div>
  );
}

export function dietPlanOf(energy: EnergyState | null, input: { today: string; targetDate: string; weight: number | null; targetWeight: number | null }): DietPlan {
  return dietPlan({ ...input, maintenance: maintenanceOf(energy)?.kcal ?? null });
}

/** PFC の決め方(たんぱく質と脂質。炭水化物は残り) */
export function PfcRuleEditor({ rule, weight, onChange }: { rule: PfcRule; weight: number | null; onChange(rule: PfcRule): void }) {
  return (
    <div className="meal-pfc-rule">
      <PartEditor label="たんぱく質(P)" part={rule.protein} onChange={(protein) => onChange({ ...rule, protein })} />
      <PartEditor label="脂質(F)" part={rule.fat} onChange={(fat) => onChange({ ...rule, fat })} />
      <p className="note">炭水化物(C)は、残りのカロリーです。</p>
      {ruleNeedsWeight(rule) && weight === null && <p className="message message--error">体重あたりで決めるには、体重を入れてください。</p>}
    </div>
  );
}

function PartEditor({ label, part, onChange }: { label: string; part: PfcPart; onChange(part: PfcPart): void }) {
  const limits = PFC_LIMITS[part.by];
  const switchTo = (by: PfcBy) => {
    if (by === part.by) return;
    // 単位を変えたら、その単位のよくある値から(たんぱく質・脂質で分けない。目安)
    onChange({ by, value: by === "percent" ? 25 : 1.5 });
  };
  return (
    <div className="meal-pfc-rule__part">
      <span className="meal-pfc-rule__label">{label}</span>
      <div className="meal-pfc-rule__by" role="radiogroup" aria-label={`${label}の決め方`}>
        {(
          [
            ["percent", "カロリーの %"],
            ["perKg", "体重あたり g"],
          ] as const
        ).map(([by, text]) => (
          <button
            key={by}
            type="button"
            role="radio"
            aria-checked={part.by === by}
            className={part.by === by ? "meal-who__chip meal-who__chip--on" : "meal-who__chip"}
            onClick={() => switchTo(by)}
          >
            {text}
          </button>
        ))}
      </div>
      <span className="meal-field__unit">
        <input
          type="number"
          inputMode="decimal"
          step={part.by === "percent" ? 1 : 0.1}
          min={limits.min}
          max={limits.max}
          value={part.value}
          aria-label={`${label}の値`}
          onChange={(e) => {
            const n = Number(e.target.value);
            if (e.target.value !== "" && Number.isFinite(n)) onChange({ ...part, value: n });
          }}
        />
        {part.by === "percent" ? "%" : "g/kg"}
      </span>
      {(part.value < limits.min || part.value > limits.max) && (
        <small className="meal-field__error">
          {limits.min}〜{limits.max} の数で入れてください
        </small>
      )}
    </div>
  );
}
