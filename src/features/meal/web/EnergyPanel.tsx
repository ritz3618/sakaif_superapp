/**
 * 1日の画面の「消費カロリーの目安」(「体重とグラフ」の上)。2026-12-10 に、内訳で整理し直した(shared/energy.ts)。
 *
 * 上: その日の推定消費 = 歩行も運動もしない日の維持カロリー + その日の歩行で増えた分 + 運動した日は1回の運動の分。
 *     1回の運動の分がまだわからないうちは、運動の分を4週の平均で含めた値にする(記録だけだと、わかるまで半年ほどかかる)。
 *     積み上げの帯(基礎代謝・生活・歩行・運動)と、目標との差。右上の「運動した」ボタンで、その日の印を付ける・外す。
 *     まだ出せないときは、参考として標準的な維持カロリー(推定基礎代謝 × 身体活動レベル)を出す。
 * 中: 記録から出した値(昨日までの4週)。推定維持カロリー・歩行も運動もしない日・1回の運動の分。
 * 下: 推定基礎代謝(と参考の標準的な維持カロリー)、歩数(実測)。
 */
import { useEffect, useState, type ReactNode } from "react";
import { featureSettingsPath } from "../../../core/shared/feature";
import { Link, type FeatureScreenProps } from "../../../core/web/feature-api";
import { ACTIVITY_LEVELS, MINUTES_PER_1000_STEPS, WALKING_METS } from "../shared/activity";
import { KCAL_PER_KG } from "../shared/analysis";
import { EXERCISE_PERIOD_LABEL, WALKING_EXTRA_METS } from "../shared/energy";
import type { EnergyState } from "../shared/types";
import { errorText, kcal } from "./format";

const FORMULA_LABELS = { mifflin: "ミフリン・セントジョー式", katch: "カッチ・マッカードル式" } as const;

const steps = (n: number) => n.toLocaleString("ja-JP");
const sign = (n: number) => (n > 0 ? "+" : n < 0 ? "−" : "±");

function time(iso: string): string {
  return new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
}

function Row({ label, value, note }: { label: string; value: string; note?: ReactNode }) {
  return (
    <div className="meal-energy__row">
      <dt>{label}</dt>
      <dd>
        <strong>{value}</strong>
        {note && <small>{note}</small>}
      </dd>
    </div>
  );
}

/** 積み上げの帯(その日の推定消費の内訳) */
function Breakdown({ parts }: { parts: { key: string; label: string; kcal: number }[] }) {
  const total = parts.reduce((s, p) => s + p.kcal, 0);
  if (total <= 0) return null;
  return (
    <div className="meal-energy__breakdown">
      <div className="meal-energy__bar" role="img" aria-label={parts.map((p) => `${p.label} ${kcal(p.kcal)} kcal`).join("、")}>
        {parts.map((p) => (
          <span key={p.key} className={`meal-energy__seg meal-energy__seg--${p.key}`} style={{ flexGrow: p.kcal }} />
        ))}
      </div>
      <ul className="meal-energy__legend">
        {parts.map((p) => (
          <li key={p.key}>
            <span className={`meal-energy__dot meal-energy__seg--${p.key}`} aria-hidden="true" />
            {p.label} <strong>{kcal(p.kcal)}</strong>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function EnergyPanel({
  apiFetch,
  featureId,
  personId,
  date,
  today,
  goalHref,
  weightHref,
}: Pick<FeatureScreenProps, "apiFetch"> & { featureId: string; personId: number; date: string; today: string; goalHref: string; weightHref: string }) {
  const [state, setState] = useState<EnergyState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    void (async () => {
      try {
        const response = await apiFetch(`/energy?person=${personId}&date=${date}`);
        const next = (await response.json()) as EnergyState;
        if (!cancelled) setState(next);
      } catch (e) {
        if (!cancelled) setError(errorText(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [apiFetch, personId, date]);

  if (error && !state) return <p className="meal-error">消費カロリーの目安を読み込めませんでした: {error}</p>;
  // 前の人・日の値は出さない(読み込みが終わるまで、場所だけ取る)
  if (!state || state.personId !== personId || state.date !== date) return <section className="panel meal-energy meal-energy--loading" aria-busy="true" />;

  const toggleExercise = async () => {
    setBusy(true);
    try {
      const response = await apiFetch("/exercise", { method: "PUT", body: JSON.stringify({ personId, date, done: !state.exercised }) });
      setState((await response.json()) as EnergyState);
      setError(null);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const level = ACTIVITY_LEVELS.find((l) => l.id === state.activityLevel)!;
  const a = state.activity;
  const measured = state.measured;
  const ex = state.exercise;
  const base = state.base;
  const isToday = date === today;
  const day = isToday ? "今日" : "この日";

  // 上の大きな数: その日の推定消費。出せなければ、参考の標準的な維持カロリー
  const est = state.dayEstimate;
  const top =
    est !== null
      ? { kcal: est.kcal, label: `${day}の推定消費`, standard: false }
      : state.maintenance !== null
        ? { kcal: state.maintenance, label: "参考: 標準的な維持カロリー", standard: true }
        : null;
  const lifeLabel = base.status === "exercise_unknown" ? "生活(運動の平均込み)" : "生活";
  const parts =
    est !== null && (base.status === "ok" || base.status === "exercise_unknown")
      ? [
          ...(state.bmr.kcal !== null && state.bmr.kcal <= base.kcal
            ? [
                { key: "bmr", label: "基礎代謝", kcal: state.bmr.kcal },
                { key: "life", label: lifeLabel, kcal: base.kcal - state.bmr.kcal },
              ]
            : [{ key: "life", label: lifeLabel, kcal: base.kcal }]),
          ...(state.walking ? [{ key: "walk", label: "歩行", kcal: state.walking.kcal }] : []),
          ...(state.exercised && ex.status === "ok" ? [{ key: "exercise", label: "運動", kcal: ex.kcal }] : []),
        ]
      : [];
  const gap = state.goalKcal !== null && top ? state.goalKcal - top.kcal : null;

  // その日の推定消費が出せない理由・注意
  const missingReason = base.status === "no_measured" ? "食事と体重の記録がたまると、記録から出した値に変わります。" : null;
  const estimateNote =
    est?.exercise === "averaged"
      ? `1回の運動の分がわかるまでは、運動の分を4週の平均(4週で${base.status === "exercise_unknown" ? base.exerciseDays : 0}回)で含めています。`
      : est?.exercise === "missing"
        ? "1回の運動の分がまだわからないので、今日の運動の分は入っていません。"
        : "";

  const exerciseNote: ReactNode =
    ex.status === "ok" ? (
      `幅 ${kcal(ex.low)}〜${kcal(ex.high)} kcal ・ ${ex.source === "active" ? "ヘルスケアのアクティブエネルギーから" : "食事と体重の記録から"}(${EXERCISE_PERIOD_LABEL}・運動した${ex.exerciseDays}日)`
    ) : ex.status === "no_exercise" ? (
      `運動した日に右上の「運動した?」を押すと、${EXERCISE_PERIOD_LABEL}の記録から1回あたりを推定します`
    ) : ex.status === "too_few" ? (
      `運動した日と、しなかった日が、それぞれ4日以上要ります(いま ${ex.exerciseDays}日・${ex.restDays}日)`
    ) : (
      <>
        まだ幅が広すぎるので出しません(運動した{ex.exerciseDays}日)。食事と体重の記録だけだと、半年ほどかかります。Apple Watch
        などのアクティブエネルギーも送ると、運動した日が数日あれば出せます(
        <Link href={featureSettingsPath(featureId)}>ショートカットの設定</Link>)
      </>
    );

  return (
    <section className="panel meal-energy" aria-label="消費カロリーの目安">
      <div className="meal-energy__head">
        <h2 className="meal-energy__title">消費カロリーの目安</h2>
        <button
          type="button"
          className={state.exercised ? "meal-energy__exercise meal-energy__exercise--on" : "meal-energy__exercise"}
          aria-pressed={state.exercised}
          disabled={busy}
          onClick={() => void toggleExercise()}
        >
          {state.exercised ? "✓ 運動した" : "運動した?"}
        </button>
      </div>
      {error && <p className="meal-error">{error}</p>}

      {top ? (
        <div className="meal-energy__top">
          <span className="meal-energy__top-label">{top.label}</span>
          <strong className="meal-energy__top-value">
            {kcal(top.kcal)}
            <small> kcal</small>
          </strong>
          {top.standard && (
            <small className="meal-energy__top-note">
              推定基礎代謝 × {state.activityFactor?.toFixed(2)}(身体活動レベル「{level.label}」)。{missingReason}
            </small>
          )}
          {!top.standard && (estimateNote || isToday) && (
            <small className="meal-energy__top-note">
              {estimateNote}
              {isToday ? `歩数は受け取った時点まで${a ? `(${time(a.updatedAt)})` : "(まだ届いていません)"}。` : ""}
            </small>
          )}
        </div>
      ) : (
        state.bmr.kcal !== null && missingReason && <p className="note">{missingReason}</p>
      )}
      <Breakdown parts={parts} />
      {gap !== null && top && (
        <dl className="meal-energy__list">
          <Row
            label="目標との差"
            value={`${sign(gap)}${kcal(Math.abs(gap))} kcal`}
            note={`${top.standard ? "標準的な維持カロリー" : `${day}の推定消費`}と比べて。毎日この差なら、1週間で ${sign(gap)}${(Math.abs(gap * 7) / KCAL_PER_KG).toFixed(1)} kg の目安`}
          />
        </dl>
      )}

      <h3 className="meal-energy__sub">記録から(昨日までの4週)</h3>
      <dl className="meal-energy__list">
        <div className="meal-energy__row">
          <dt>推定維持カロリー</dt>
          <dd>
            {measured.status === "ok" ? (
              <>
                <strong>{kcal(measured.kcal)} kcal</strong>
                <small>
                  食事と体重から(歩行・運動も込みの1日の平均){measured.lowAccuracy ? "。記録のない日が多く、精度が低め" : ""} ・ <Link href={weightHref}>くわしく</Link>
                </small>
              </>
            ) : (
              <>
                <strong>—</strong>
                <small>
                  {measured.status === "too_few_records"
                    ? `食事の記録が ${measured.needed} 日分たまると出ます(いま ${measured.recordedDays} 日)`
                    : "体重の記録が足りません(7日以上あけて2日分以上)"}
                </small>
              </>
            )}
          </dd>
        </div>
        <Row
          label="歩行も運動もしない日"
          value={base.status === "ok" ? `${kcal(base.kcal)} kcal` : "—"}
          note={
            base.status === "ok"
              ? `推定維持カロリー − 歩行 ${kcal(base.walkAvg)}${base.exerciseDays > 0 ? ` − 運動 ${kcal(base.exerciseAvg)}(4週で${base.exerciseDays}回)` : ""}(1日の平均)${base.stepsDays === 0 ? "。歩数が届いていないので、歩行の分は引いていません" : ""}`
              : base.status === "exercise_unknown"
                ? `1回の運動の分がわかると出ます(運動の分を含めた値は ${kcal(base.kcal)} kcal = 推定維持カロリー − 歩行 ${kcal(base.walkAvg)})`
                : "推定維持カロリーが出ると出ます"
          }
        />
        <Row label="1回の運動" value={ex.status === "ok" ? `約 ${kcal(ex.kcal)} kcal` : "—"} note={exerciseNote} />
      </dl>

      <h3 className="meal-energy__sub">体と歩数</h3>
      <dl className="meal-energy__list">
        {state.bmr.kcal !== null ? (
          <Row
            label="推定基礎代謝"
            value={`${kcal(state.bmr.kcal)} kcal`}
            note={
              <>
                {FORMULA_LABELS[state.bmr.formula]}・体重 {state.weight} kg
                {!top?.standard && state.maintenance !== null && (
                  <>
                    <br />
                    参考: 標準的な維持カロリー {kcal(state.maintenance)} kcal(基礎代謝 × {state.activityFactor?.toFixed(2)}・身体活動レベル「{level.label}」)
                  </>
                )}
                {state.maintenance === null && (
                  <>
                    <br />
                    参考の標準的な維持カロリーは、18歳未満は食事摂取基準の値が別なので出しません
                  </>
                )}
              </>
            }
          />
        ) : (
          <div className="meal-energy__row meal-energy__row--missing">
            <dt>推定基礎代謝</dt>
            <dd>
              <small>
                {state.bmr.missing.join("・")}が要ります(<Link href={goalHref}>目標の画面で入れる</Link>)
              </small>
            </dd>
          </div>
        )}
        {a ? (
          <Row
            label="歩数(実測)"
            value={a.steps != null ? `${steps(a.steps)} 歩` : "—"}
            note={[
              state.walking ? `歩行で増えた分 ${kcal(state.walking.kcal)} kcal(${state.walking.minutes}分)` : null,
              a.distanceKm != null ? `${a.distanceKm.toFixed(1)} km` : null,
              a.activeKcal != null ? `アクティブエネルギー ${kcal(a.activeKcal)} kcal` : null,
              state.stepsAvg7 !== null ? `前の7日の平均 ${steps(state.stepsAvg7)} 歩` : null,
            ]
              .filter(Boolean)
              .join(" ・ ")}
          />
        ) : (
          <div className="meal-energy__row meal-energy__row--missing">
            <dt>歩数(実測)</dt>
            <dd>
              <small>
                {state.receivesSteps ? (
                  <>
                    {day}の歩数はまだ届いていません
                    {state.stepsAvg7 !== null ? `(前の7日の平均 ${steps(state.stepsAvg7)} 歩)` : ""}。
                    <Link href={featureSettingsPath(featureId)}>ショートカットの設定</Link>
                  </>
                ) : (
                  "ログインのない家族は、歩数を受け取れません"
                )}
              </small>
            </dd>
          </div>
        )}
      </dl>
      <p className="note meal-energy__foot">
        歩行で増えた分は、1,000歩 ≒ {MINUTES_PER_1000_STEPS}分・{WALKING_METS}メッツ(「健康づくりのための身体活動・運動ガイド2023」)から、座って休んでいるときの1メッツ分を除いた
        {WALKING_EXTRA_METS}メッツ × 時間 × 体重 です。標準的な維持カロリーの身体活動レベルは「日本人の食事摂取基準(2025年版)」の値です。どれも目安で、記録が多いほど、記録から出した値が確かになります。
      </p>
    </section>
  );
}
