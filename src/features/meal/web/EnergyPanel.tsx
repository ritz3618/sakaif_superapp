/**
 * 1日の画面の「運動」の帯と「消費カロリーの目安」(「体重とグラフ」の上)。2026-12-10 に並びを変えた(ユーザー指定)。
 *
 * 運動の帯: 食事の区分と同じ形の帯で、その日に運動したかの印を付ける・外す(印の効き目が、すぐ下の目安に出る)。
 * 目安(上から):
 *   1. 推定維持カロリー(食事と体重の記録から。昨日までの4週の平均)。積み上げの帯で、基礎代謝・生活・歩行・運動の内訳。
 *   2. 推定基礎代謝(式から)。参考として、標準的な維持カロリー(推定基礎代謝 × 活動レベルの係数)。
 *   3. 歩数による消費カロリー(その日の歩数から、歩行で増えた分)・運動による推定消費カロリー(1回あたり)。
 *   4. その他: その日の推定消費・歩行も運動もしない日・目標との差・歩数のくわしい値。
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

/** 運動の帯の絵(走る人) */
function RunIcon() {
  return (
    <svg width={22} height={22} viewBox="0 0 24 24" aria-hidden="true" className="meal-slot__icon">
      <circle cx="14.5" cy="4.5" r="2" fill="currentColor" />
      <path
        d="M7 21l3.5-5 2.5 2v3M10.5 16l1.5-6 3 2.5h3.5M12 10l-3.5 1L7 14"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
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

  // 前の人・日の値は出さない(読み込みが終わるまで、場所だけ取る)
  const ready = state !== null && state.personId === personId && state.date === date;
  const isToday = date === today;
  const day = isToday ? "今日" : "この日";

  const toggleExercise = async () => {
    if (!ready) return;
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

  const exercised = ready && state.exercised;
  // 帯に出すのは、幅が十分に狭いときだけ(まだ幅が広いうちは、その日の推定消費にも使わない)
  const exKcal = ready && state.exercise.status === "ok" && state.exercise.precise ? state.exercise.kcal : null;
  const band = (
    <section className="meal-slot meal-slot--exercise" aria-label="運動">
      <div className="meal-slot__band">
        <RunIcon />
        <h2 className="meal-slot__title">運動</h2>
        <span className="meal-slot__count">{exercised ? `${day}は運動した` : ""}</span>
        <button
          type="button"
          className={exercised ? "meal-slot__record meal-slot__record--on" : "meal-slot__record"}
          aria-pressed={exercised}
          aria-label={`${day}に運動した`}
          disabled={!ready || busy}
          onClick={() => void toggleExercise()}
        >
          {exercised ? "✓ した" : "した"}
        </button>
        <span className="meal-slot__kcal">{exercised && exKcal !== null ? `${kcal(exKcal)}kcal` : ""}</span>
      </div>
    </section>
  );

  if (error && !state) return <p className="meal-error">消費カロリーの目安を読み込めませんでした: {error}</p>;
  if (!ready)
    return (
      <>
        {band}
        <section className="panel meal-energy meal-energy--loading" aria-busy="true" />
      </>
    );

  const level = ACTIVITY_LEVELS.find((l) => l.id === state.activityLevel)!;
  const a = state.activity;
  const measured = state.measured;
  const ex = state.exercise;
  const base = state.base;

  // 1. 推定維持カロリーの内訳(4週の平均)。基礎代謝 + 生活 + 歩行 + 運動 = 推定維持カロリー
  const parts =
    measured.status === "ok" && (base.status === "ok" || base.status === "exercise_unknown")
      ? (() => {
          const life = base.kcal;
          const lifeLabel = base.status === "exercise_unknown" ? "生活(運動込み)" : "生活";
          const walk = { key: "walk", label: "歩行", kcal: base.walkAvg };
          const exercise = base.status === "ok" && base.exerciseAvg > 0 ? [{ key: "exercise", label: "運動", kcal: base.exerciseAvg }] : [];
          const bmrKcal = state.bmr.kcal;
          const head =
            bmrKcal !== null && bmrKcal <= life
              ? [
                  { key: "bmr", label: "基礎代謝", kcal: bmrKcal },
                  { key: "life", label: lifeLabel, kcal: life - bmrKcal },
                ]
              : [{ key: "life", label: lifeLabel, kcal: life }];
          return [...head, ...(walk.kcal > 0 ? [walk] : []), ...exercise];
        })()
      : [];

  // 4. その日の推定消費と、目標との差(推定消費 → 推定維持カロリー → 標準的な維持カロリーの順に、出せるもので比べる)
  const est = state.dayEstimate;
  const compare =
    est !== null
      ? { kcal: est.kcal, label: `${day}の推定消費` }
      : measured.status === "ok"
        ? { kcal: measured.kcal, label: "推定維持カロリー" }
        : state.maintenance !== null
          ? { kcal: state.maintenance, label: "標準的な維持カロリー" }
          : null;
  const gap = state.goalKcal !== null && compare ? state.goalKcal - compare.kcal : null;
  const estimateNote =
    est === null
      ? ""
      : [
          `${est.exercise === "averaged" ? "歩かない日(運動の平均込み)" : "歩行も運動もしない日"} ${kcal(est.kcal - (state.walking?.kcal ?? 0) - (state.exercised && exKcal !== null && est.exercise === null ? exKcal : 0))}`,
          state.walking ? `+ 歩行 ${kcal(state.walking.kcal)}` : null,
          state.exercised && exKcal !== null ? `+ 運動 ${kcal(exKcal)}` : null,
        ]
          .filter(Boolean)
          .join(" ") +
        (est.exercise === "averaged"
          ? `(1回の運動の分が確かになるまでは、運動の分を4週の平均で含めています)`
          : est.exercise === "missing"
            ? `(1回の運動の分がまだ確かでないので、${day}の運動の分は入っていません)`
            : "") +
        (isToday ? `。歩数は受け取った時点まで${a ? `(${time(a.updatedAt)})` : "(まだ届いていません)"}` : "");

  const exerciseNote: ReactNode =
    ex.status === "ok" ? (
      <>
        {!ex.precise && <b>まだ幅が広い ・ </b>}幅 {kcal(ex.low)}〜{kcal(ex.high)} kcal ・{" "}
        {ex.source === "active" ? "ヘルスケアのアクティブエネルギーから" : "体重の変化・食べた量・運動した日から"}({ex.days}日・運動した{ex.exerciseDays}日)
        {!ex.precise && "。幅が狭くなるまでは、その日の推定消費には入れません(記録が半年ほどたまると狭くなります)"}
      </>
    ) : ex.status === "no_exercise" ? (
      `運動した日に、上の「運動」の帯の「した」を押すと、${EXERCISE_PERIOD_LABEL}の記録から1回あたりを推定します`
    ) : ex.status === "too_few" ? (
      `運動した日と、しなかった日が、それぞれ4日以上要ります(いま ${ex.exerciseDays}日・${ex.restDays}日)`
    ) : (
      <>
        {`体重の変化・食べた量・運動した日から出しますが、まだ幅が広すぎます(${ex.days}日・運動した${ex.exerciseDays}日)。`}
        {"体重の日々の揺れが運動の分より大きいので、幅つきで出るまで3〜4か月、確かになるまで半年ほどかかります。"}
        Apple Watch などのアクティブエネルギーも送ると、運動した日が数日あれば出せます(
        <Link href={featureSettingsPath(featureId)}>ショートカットの設定</Link>)
      </>
    );

  const walkNote = a
    ? a.steps != null
      ? `${day}の${steps(a.steps)}歩(約${state.walking?.minutes ?? 0}分)から。座って休んでいるときより増えた分`
      : `${day}の歩数は届いていません`
    : state.receivesSteps
      ? `${day}の歩数はまだ届いていません`
      : "ログインのない家族は、歩数を受け取れません";

  return (
    <>
      {band}
      <section className="panel meal-energy" aria-label="消費カロリーの目安">
        <h2 className="meal-energy__title">消費カロリーの目安</h2>
        {error && <p className="meal-error">{error}</p>}

        {/* 1. 推定維持カロリー */}
        <div className="meal-energy__top">
          <span className="meal-energy__top-label">推定維持カロリー</span>
          <strong className="meal-energy__top-value">
            {measured.status === "ok" ? kcal(measured.kcal) : "—"}
            <small> kcal</small>
          </strong>
          <small className="meal-energy__top-note">
            {measured.status === "ok" ? (
              <>
                食事と体重の記録から出した、昨日までの4週の1日の平均(歩行・運動も込み)
                {measured.lowAccuracy ? "。記録のない日が多く、精度が低め" : ""} ・ <Link href={weightHref}>くわしく</Link>
              </>
            ) : measured.status === "too_few_records" ? (
              `食事の記録が ${measured.needed} 日分たまると出ます(いま ${measured.recordedDays} 日)。それまでは下の標準的な維持カロリーを参考に`
            ) : (
              "体重の記録が足りません(7日以上あけて2日分以上)。それまでは下の標準的な維持カロリーを参考に"
            )}
          </small>
        </div>
        <Breakdown parts={parts} />

        {/* 2. 推定基礎代謝(参考: 標準的な維持カロリー) */}
        <dl className="meal-energy__list">
          {state.bmr.kcal !== null ? (
            <Row
              label="推定基礎代謝"
              value={`${kcal(state.bmr.kcal)} kcal`}
              note={
                <>
                  {FORMULA_LABELS[state.bmr.formula]}・体重 {state.weight} kg
                  <br />
                  {state.maintenance !== null ? (
                    <>
                      参考: 標準的な維持カロリー <b>{kcal(state.maintenance)} kcal</b>(基礎代謝 × {state.activityFactor}・活動レベル「{level.label}」・
                      <Link href={goalHref}>変える</Link>)
                    </>
                  ) : (
                    "参考の標準的な維持カロリーは、18歳未満は係数が別なので出しません"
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

          {/* 3. 歩数・運動による消費 */}
          <Row label="歩数による消費カロリー" value={state.walking ? `+${kcal(state.walking.kcal)} kcal` : "—"} note={walkNote} />
          <Row label="運動による推定消費カロリー" value={ex.status === "ok" ? `約 ${kcal(ex.kcal)} kcal/回` : "—"} note={exerciseNote} />
        </dl>

        {/* 4. その他 */}
        <h3 className="meal-energy__sub">その他</h3>
        <dl className="meal-energy__list">
          <Row label={`${day}の推定消費`} value={est ? `${kcal(est.kcal)} kcal` : "—"} note={est ? estimateNote : "推定維持カロリーが出ると出ます"} />
          <Row
            label="歩行も運動もしない日"
            value={base.status === "ok" ? `${kcal(base.kcal)} kcal` : "—"}
            note={
              base.status === "ok"
                ? `推定維持カロリー − 歩行 ${kcal(base.walkAvg)}${base.exerciseDays > 0 ? ` − 運動 ${kcal(base.exerciseAvg)}(4週で${base.exerciseDays}回)` : ""}(1日の平均)${base.stepsDays === 0 ? "。歩数が届いていないので、歩行の分は引いていません" : ""}`
                : base.status === "exercise_unknown"
                  ? `1回の運動の分が確かになると出ます(運動の分を含めた値は ${kcal(base.kcal)} kcal = 推定維持カロリー − 歩行 ${kcal(base.walkAvg)})`
                  : "推定維持カロリーが出ると出ます"
            }
          />
          {gap !== null && compare && (
            <Row
              label="目標との差"
              value={`${sign(gap)}${kcal(Math.abs(gap))} kcal`}
              note={`${compare.label}と比べて。毎日この差なら、1週間で ${sign(gap)}${(Math.abs(gap * 7) / KCAL_PER_KG).toFixed(1)} kg の目安`}
            />
          )}
          {a && (
            <Row
              label="歩数(実測)"
              value={a.steps != null ? `${steps(a.steps)} 歩` : "—"}
              note={[
                a.distanceKm != null ? `${a.distanceKm.toFixed(1)} km` : null,
                a.activeKcal != null ? `アクティブエネルギー ${kcal(a.activeKcal)} kcal` : null,
                state.stepsAvg7 !== null ? `前の7日の平均 ${steps(state.stepsAvg7)} 歩` : null,
                `受け取り ${time(a.updatedAt)}`,
              ]
                .filter(Boolean)
                .join(" ・ ")}
            />
          )}
          {!a && state.receivesSteps && (
            <div className="meal-energy__row meal-energy__row--missing">
              <dt>歩数(実測)</dt>
              <dd>
                <small>
                  {day}の歩数はまだ届いていません
                  {state.stepsAvg7 !== null ? `(前の7日の平均 ${steps(state.stepsAvg7)} 歩)` : ""}。
                  <Link href={featureSettingsPath(featureId)}>ショートカットの設定</Link>
                </small>
              </dd>
            </div>
          )}
        </dl>
        <p className="note meal-energy__foot">
          歩数による消費は、1,000歩 ≒ {MINUTES_PER_1000_STEPS}分・{WALKING_METS}メッツ(「健康づくりのための身体活動・運動ガイド2023」)から、座って休んでいるときの1メッツ分を除いた
          {WALKING_EXTRA_METS}メッツ × 時間 × 体重 です。標準的な維持カロリーの係数は、計算サイトで広く使われる5段階の値です。どれも目安で、記録が多いほど、記録から出した値が確かになります。
        </p>
      </section>
    </>
  );
}
