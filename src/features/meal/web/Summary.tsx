/**
 * その日の目標に対する、いまの摂取量(13-3)。カロリーと PFC それぞれの達成と、PFC バランス(いま・目標)。
 * 達成の判定は 13-5(確定): タンパク質は目標以上、脂質と炭水化物は目標の ±10% 以内。
 */
import { Link } from "../../../core/web/feature-api";
import { pfcAchievement, pfcBalance } from "../shared/nutrition";
import type { Achievement, Goal, Nutrients } from "../shared/types";
import { grams, kcal } from "./format";

const MACROS = [
  { key: "protein", label: "P", name: "タンパク質" },
  { key: "fat", label: "F", name: "脂質" },
  { key: "carbs", label: "C", name: "炭水化物" },
] as const;

function statusText(status: Achievement, intake: number, target: number): string {
  if (status === "ok") return "達成";
  const diff = Math.abs(intake - target);
  return status === "under" ? `あと${grams(diff)}g` : `${grams(diff)}g 多い`;
}

function Bar({ value, max, over }: { value: number; max: number; over?: boolean }) {
  const width = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div className="meal-bar" aria-hidden="true">
      <div className={over ? "meal-bar__fill meal-bar__fill--over" : "meal-bar__fill"} style={{ width: `${width}%` }} />
    </div>
  );
}

function BalanceBar({ label, value }: { label: string; value: Nutrients | null }) {
  const balance = value ? pfcBalance(value) : null;
  return (
    <div className="meal-balance__row">
      <span className="meal-balance__label">{label}</span>
      {balance ? (
        <div className="meal-balance__bar" role="img" aria-label={`P ${Math.round(balance.protein)}%、F ${Math.round(balance.fat)}%、C ${Math.round(balance.carbs)}%`}>
          {MACROS.map((m) => (
            <span key={m.key} className={`meal-balance__part meal-balance__part--${m.key}`} style={{ width: `${balance[m.key]}%` }}>
              {balance[m.key] >= 12 ? `${m.label} ${Math.round(balance[m.key])}%` : ""}
            </span>
          ))}
        </div>
      ) : (
        <span className="meal-balance__empty">—</span>
      )}
    </div>
  );
}

export function Summary({ intake, goal, goalHref }: { intake: Nutrients; goal: Goal | null; goalHref: string }) {
  if (!goal) {
    return (
      <section className="panel meal-summary">
        <div className="meal-summary__kcal">
          <span className="meal-summary__big">{kcal(intake.kcal)}</span>
          <span className="meal-summary__unit">kcal</span>
        </div>
        <p className="note">
          P {grams(intake.protein)}g ・ F {grams(intake.fat)}g ・ C {grams(intake.carbs)}g
        </p>
        <Link className="meal-summary__goal-link" href={goalHref}>
          目標を設定する
        </Link>
      </section>
    );
  }
  const left = goal.kcal - intake.kcal;
  const achievement = pfcAchievement(intake, goal);
  return (
    <section className="panel meal-summary">
      <div className="meal-summary__head">
        <div className="meal-summary__kcal">
          <span className="meal-summary__big">{kcal(intake.kcal)}</span>
          <span className="meal-summary__unit">/ {kcal(goal.kcal)} kcal</span>
        </div>
        <span className={left < 0 ? "meal-summary__left meal-summary__left--over" : "meal-summary__left"}>
          {left < 0 ? `${kcal(-left)} kcal オーバー` : `残り ${kcal(left)} kcal`}
        </span>
      </div>
      <Bar value={intake.kcal} max={goal.kcal} over={left < 0} />
      <ul className="meal-macros">
        {MACROS.map((m) => {
          const status = achievement[m.key];
          return (
            <li key={m.key} className="meal-macro">
              <div className="meal-macro__head">
                <span className="meal-macro__name">
                  <b className={`meal-macro__badge meal-macro__badge--${m.key}`}>{m.label}</b>
                  {m.name}
                </span>
                <span className="meal-macro__value">
                  {grams(intake[m.key])} / {grams(goal[m.key])}g
                </span>
              </div>
              <Bar value={intake[m.key]} max={goal[m.key]} over={status === "over"} />
              <span className={`meal-macro__status meal-macro__status--${status}`}>
                {status === "ok" ? "✓ " : ""}
                {statusText(status, intake[m.key], goal[m.key])}
              </span>
            </li>
          );
        })}
      </ul>
      <div className="meal-balance">
        <BalanceBar label="いま" value={intake} />
        <BalanceBar label="目標" value={goal} />
      </div>
      <Link className="meal-summary__goal-link" href={goalHref}>
        目標を変える
      </Link>
    </section>
  );
}
