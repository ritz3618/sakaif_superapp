/**
 * 栄養サマリー(カロミルのメイン画面に合わせる。13-3)。
 * カロリーは大きく「1,112 / 2,800kcal」と「あと 1,688kcal」。PFC は3列(P・F・C を横に並べる)で「93.8 / 182.0g」、棒、「あと ○g」。
 * 棒は目標(100%)の位置に区切りを入れ、その先(125% まで)に食べ過ぎの分を出す。右上の鉛筆で目標の画面を開く。
 * 達成の判定は 13-5(確定): タンパク質は目標以上、脂質と炭水化物は目標の ±10% 以内。
 * PFC バランス(いま・目標)は、同じカードの下に出す(2026-12-08 に別のカードからまとめた。2列だと炭水化物の右が空いていたため)。
 * あわせて「7日平均」(その日の前の7日のうち、記録のあった日の平均。2026-12-09)も出す。
 * カロリーの棒の下に「収支」(その日の消費と摂取。2026-12-11。中身は EnergyPanel.tsx の EnergyBalance)。
 * 第二段階: 目標の出どころ(曜日別・チートデイ・切れ食い)を見出しの横に出す。切れ食いの日は、超えても警告の色にしない(relaxed)。
 */
import type { ReactNode } from "react";
import { Link } from "../../../core/web/feature-api";
import { pfcAchievement, pfcBalance } from "../shared/nutrition";
import type { Achievement, Goal, Nutrients } from "../shared/types";
import { grams, kcal } from "./format";

const MACROS = [
  { key: "protein", label: "P", name: "たんぱく質" },
  { key: "fat", label: "F", name: "脂質" },
  { key: "carbs", label: "C", name: "炭水化物" },
] as const;

/** 棒の右端は目標の 125%(目標の位置に区切りを入れる) */
const BAR_MAX = 1.25;

function statusText(status: Achievement, intake: number, target: number): string {
  const diff = Math.abs(intake - target);
  if (status === "ok") return intake < target ? `あと${grams(diff)}g` : "達成";
  return status === "under" ? `あと${grams(diff)}g` : `${grams(diff)}g 多い`;
}

function Bar({ value, max, tone }: { value: number; max: number; tone: string }) {
  const ratio = max > 0 ? Math.min(BAR_MAX, value / max) : 0;
  const goalAt = 100 / BAR_MAX;
  const normal = Math.min(1, ratio) * goalAt;
  const over = Math.max(0, ratio - 1) * goalAt;
  return (
    <div className="meal-bar" aria-hidden="true">
      <div className={`meal-bar__fill meal-bar__fill--${tone}`} style={{ width: `${normal}%` }} />
      {over > 0 && <div className="meal-bar__over" style={{ left: `${goalAt}%`, width: `${over}%` }} />}
      <div className="meal-bar__goal" style={{ left: `${goalAt}%` }} />
    </div>
  );
}

function EditIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 20h4L19 9l-4-4L4 16Z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
      <path d="M13 7l4 4" fill="none" stroke="currentColor" strokeWidth="2" />
    </svg>
  );
}

export function Summary({
  intake,
  goal,
  goalHref,
  badge = null,
  relaxed = false,
  weekAverage = null,
  balance = null,
}: {
  intake: Nutrients;
  goal: Goal | null;
  goalHref: string;
  badge?: string | null;
  relaxed?: boolean;
  weekAverage?: { intake: Nutrients; days: number } | null;
  balance?: ReactNode;
}) {
  const left = goal ? goal.kcal - intake.kcal : 0;
  const achievement = goal ? pfcAchievement(intake, goal) : null;
  return (
    <section className="panel meal-summary">
      <div className="meal-summary__title">
        <h2>栄養サマリー</h2>
        {badge && <span className="meal-summary__badge">{badge}</span>}
        <Link className="meal-summary__edit" href={goalHref} aria-label="目標を変える">
          <EditIcon />
        </Link>
      </div>
      <div className="meal-summary__kcal-row">
        <div className="meal-summary__kcal">
          <span className="meal-summary__big">{kcal(intake.kcal)}</span>
          {goal && <span className="meal-summary__goal"> / {kcal(goal.kcal)}</span>}
          <span className="meal-summary__unit">kcal</span>
        </div>
        {goal && (
          <span className={left < 0 && !relaxed ? "meal-summary__left meal-summary__left--over" : "meal-summary__left"}>
            {left < 0 ? `${kcal(-left)}kcal オーバー` : `あと${kcal(left)}kcal`}
          </span>
        )}
      </div>
      {goal ? (
        <Bar value={intake.kcal} max={goal.kcal} tone="kcal" />
      ) : (
        <Link className="meal-summary__goal-link" href={goalHref}>
          目標を設定すると、あと何 kcal・何 g 食べられるかが出ます
        </Link>
      )}
      {balance}
      <ul className="meal-macros">
        {MACROS.map((m) => {
          const raw = achievement?.[m.key];
          // 切れ食いの日は、超えても警告の色にしない
          const status = relaxed && raw === "over" ? "free" : raw;
          return (
            <li key={m.key} className="meal-macro">
              <span className="meal-macro__name">
                <b className={`meal-macro__badge meal-macro__badge--${m.key}`}>{m.label}</b>
                {m.name}
              </span>
              <div className="meal-macro__value">
                <strong>{grams(intake[m.key])}</strong>
                <span>{goal ? ` / ${grams(goal[m.key])}g` : "g"}</span>
              </div>
              {goal && <Bar value={intake[m.key]} max={goal[m.key]} tone={m.key} />}
              {goal && status && (
                <span className={`meal-macro__status meal-macro__status--${status}`}>
                  {status === "ok" ? "✓ " : ""}
                  {status === "free" ? `${grams(intake[m.key] - goal[m.key])}g 多め` : statusText(status, intake[m.key], goal[m.key])}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <div className="meal-balance">
        <h3 className="meal-balance__title">PFCバランス</h3>
        <BalanceBar label="いま" value={intake.kcal > 0 || intake.protein + intake.fat + intake.carbs > 0 ? intake : null} />
        {weekAverage && <BalanceBar label="7日平均" value={weekAverage.intake} note={`前の7日のうち、記録のあった${weekAverage.days}日の平均`} />}
        {goal && <BalanceBar label="目標" value={goal} />}
      </div>
    </section>
  );
}

function BalanceBar({ label, value, note }: { label: string; value: Nutrients | null; note?: string }) {
  const balance = value ? pfcBalance(value) : null;
  return (
    <div className="meal-balance__row" title={note}>
      <span className="meal-balance__label">{label}</span>
      {balance ? (
        <div
          className="meal-balance__bar"
          role="img"
          aria-label={`${note ? `${note}: ` : ""}P ${Math.round(balance.protein)}%、F ${Math.round(balance.fat)}%、C ${Math.round(balance.carbs)}%`}
        >
          {MACROS.map((m) => (
            <span key={m.key} className={`meal-balance__part meal-balance__part--${m.key}`} style={{ width: `${balance[m.key]}%` }}>
              {balance[m.key] >= 12 ? `${m.label} ${Math.round(balance[m.key])}%` : ""}
            </span>
          ))}
        </div>
      ) : (
        <span className="meal-balance__empty">まだ記録がありません</span>
      )}
    </div>
  );
}
