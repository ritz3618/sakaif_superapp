/**
 * 1日の画面の消費カロリーまわり(計算は shared/energy.ts)。2026-12-11 に2回作り直した(ユーザー指定)。
 *
 * - useEnergy: その日の消費カロリーの目安(GET /energy)を読む。1日の画面が1回だけ読み、下の2か所で使う。
 * - EnergyBalance: 栄養サマリーの中の「収支」。その日の消費(基礎代謝・生活・歩行・筋トレ)と摂取を同じ目盛りの2本の棒で並べ、
 *   差(食べた − 使った)と、毎日この差なら1週間で何 kg のペースかを出す。
 * - EnergyPanel: 「筋トレ」の帯(した日の印)と「維持カロリー」。維持カロリーは1本の棒で、基礎代謝・生活・歩行・筋トレを色分けし、
 *   生活と歩行の境目(運動しない日 | 運動)に区切りを入れる。棒の上には数を書かない。下に筋トレ1回の式と「くわしく」。
 */
import { useEffect, useState, type ReactNode } from "react";
import { featureSettingsPath } from "../../../core/shared/feature";
import { Link, type FeatureScreenProps } from "../../../core/web/feature-api";
import { ACTIVITY_LEVELS, MINUTES_PER_1000_STEPS, WALKING_METS } from "../shared/activity";
import { KCAL_PER_KG } from "../shared/analysis";
import { EXERCISE_METS_PRESETS, WALKING_EXTRA_METS } from "../shared/energy";
import type { EnergyState } from "../shared/types";
import { errorText, kcal } from "./format";

const FORMULA_LABELS = { mifflin: "ミフリン・セントジョー式", katch: "カッチ・マッカードル式" } as const;

const steps = (n: number) => n.toLocaleString("ja-JP");
const sign = (n: number) => (n > 0 ? "+" : n < 0 ? "−" : "±");
const signed = (n: number) => `${sign(n)}${kcal(Math.abs(n))}`;
/** 毎日この差なら、1週間で何 kg か */
const weeklyKg = (diff: number) => `${sign(diff)}${(Math.abs(diff * 7) / KCAL_PER_KG).toFixed(1)}`;
const hours = (minutes: number) => `${Math.round((minutes / 60) * 100) / 100}時間`;

function time(iso: string): string {
  return new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
}

type Part = { key: "bmr" | "life" | "walk" | "exercise"; label: string; kcal: number; note?: string };

/** 基礎代謝が運動しない日の分より大きいとき(記録が少ない・式が合わない)は、分けずに1本で出す */
function baseParts(state: EnergyState, base: number): Part[] {
  const bmr = state.bmr.kcal;
  return bmr !== null && bmr <= base
    ? [
        { key: "bmr", label: "基礎代謝", kcal: bmr },
        { key: "life", label: "生活", kcal: base - bmr },
      ]
    : [{ key: "life", label: "基礎代謝+生活", kcal: base }];
}

function Legend({ parts }: { parts: Part[] }) {
  return (
    <ul className="meal-energy__legend">
      {parts.map((p) => (
        <li key={p.key}>
          <span className={`meal-energy__dot meal-energy__seg--${p.key}`} aria-hidden="true" />
          {p.label} <strong>{kcal(p.kcal)}</strong>
          {p.note && <span>{p.note}</span>}
        </li>
      ))}
    </ul>
  );
}

function Segments({ parts }: { parts: Part[] }) {
  return (
    <>
      {parts
        .filter((p) => p.kcal > 0)
        .map((p) => (
          <span key={p.key} className={`meal-energy__seg meal-energy__seg--${p.key}`} style={{ flexGrow: p.kcal }} />
        ))}
    </>
  );
}

/** その日の消費カロリーの目安を読む。人・日が変わったら読み直す。前の人・日の値は返さない */
export function useEnergy(apiFetch: FeatureScreenProps["apiFetch"], personId: number, date: string) {
  const [state, setState] = useState<EnergyState | null>(null);
  const [error, setError] = useState<string | null>(null);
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
  const ready = state !== null && state.personId === personId && state.date === date;
  return { state: ready ? state : null, error, setState, setError };
}

export type Energy = ReturnType<typeof useEnergy>;

/**
 * 栄養サマリーの中の「収支」。摂取は画面の記録の合計(記録を足すとすぐ変わる)。
 * 消費の棒と摂取の棒は同じ目盛り。足りない分は摂取の棒の先に斜線、超えた分は色を変える。
 */
export function EnergyBalance({ energy, intake, isToday }: { energy: Energy; intake: number; isToday: boolean }) {
  const state = energy.state;
  if (!state) {
    return energy.error ? (
      <p className="meal-error">消費カロリーを読み込めませんでした: {energy.error}</p>
    ) : (
      <div className="meal-kcal-balance meal-kcal-balance--loading" aria-busy="true" />
    );
  }
  const day = isToday ? "今日" : "この日";
  const est = state.dayEstimate;
  const measured = state.measured;
  if (!est) {
    return (
      <div className="meal-kcal-balance">
        <h3 className="meal-kcal-balance__title">収支</h3>
        <p className="meal-kcal-balance__note">
          {measured.status === "too_few_records"
            ? `食事の記録が ${measured.needed} 日分たまると、消費カロリーと比べた収支が出ます(いま ${measured.recordedDays} 日)`
            : measured.status === "too_few_weights"
              ? "体重の記録が足りないので、収支はまだ出せません(7日以上あけて2日分以上)"
              : "体重を記録すると、収支が出ます"}
        </p>
      </div>
    );
  }
  const a = state.activity;
  const parts: Part[] = [
    ...baseParts(state, est.base),
    { key: "walk", label: "歩行", kcal: est.walking, note: a?.steps != null ? `(${steps(a.steps)}歩)` : undefined },
    { key: "exercise", label: "筋トレ", kcal: est.exercise, note: state.exercised ? undefined : "(しない日)" },
  ];
  const burn = est.kcal;
  const max = Math.max(burn, intake, 1);
  const pct = (n: number) => `${(n / max) * 100}%`;
  const diff = intake - burn;
  const ate = intake > 0;
  const note = [
    `消費は${day}1日分の見込み`,
    isToday ? (a ? `歩数は ${time(a.updatedAt)} に届いた分まで` : state.receivesSteps ? "歩数はまだ届いていません" : null) : null,
  ]
    .filter(Boolean)
    .join("。");
  return (
    <div className="meal-kcal-balance">
      <div className="meal-kcal-balance__head">
        <h3 className="meal-kcal-balance__title">収支</h3>
        {ate ? (
          <>
            <strong className={`meal-kcal-balance__diff meal-kcal-balance__diff--${diff < 0 ? "less" : "more"}`}>
              {signed(diff)}
              <small> kcal</small>
            </strong>
            <span className="meal-kcal-balance__pace">1週間で {weeklyKg(diff)} kg ペース</span>
          </>
        ) : (
          <span className="meal-kcal-balance__pace">{day}の食事の記録はまだありません</span>
        )}
      </div>
      <div className="meal-kcal-balance__row">
        <span className="meal-kcal-balance__label">消費</span>
        <div className="meal-kcal-balance__track">
          <div
            className="meal-kcal-balance__bar"
            style={{ width: pct(burn) }}
            role="img"
            aria-label={`消費 ${kcal(burn)} kcal: ${parts.map((p) => `${p.label} ${kcal(p.kcal)}`).join("、")}`}
          >
            <Segments parts={parts} />
          </div>
        </div>
        <span className="meal-kcal-balance__value">{kcal(burn)}</span>
      </div>
      <div className="meal-kcal-balance__row">
        <span className="meal-kcal-balance__label">摂取</span>
        <div className="meal-kcal-balance__track" role="img" aria-label={`摂取 ${kcal(intake)} kcal`}>
          <div className="meal-kcal-balance__bar meal-kcal-balance__bar--intake" style={{ width: pct(Math.min(intake, burn)) }} />
          {diff > 0 && <div className="meal-kcal-balance__over" style={{ left: pct(burn), width: pct(diff) }} />}
          {diff < 0 && <div className="meal-kcal-balance__short" style={{ left: pct(intake), width: pct(-diff) }} />}
        </div>
        <span className="meal-kcal-balance__value">{kcal(intake)}</span>
      </div>
      <Legend parts={parts} />
      <p className="meal-kcal-balance__note">{note}。</p>
    </div>
  );
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="meal-energy__detail">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** 筋トレの帯の絵(ダンベル) */
function DumbbellIcon() {
  return (
    <svg width={22} height={22} viewBox="0 0 24 24" aria-hidden="true" className="meal-slot__icon">
      <path
        d="M3 9.5v5M6 7v10M18 7v10M21 9.5v5M6 12h12"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** 維持カロリーの1本の棒。運動しない日(基礎代謝・生活)と運動(歩行・筋トレ)の境目に区切りを入れる */
function MaintenanceBar({ rest, moving }: { rest: Part[]; moving: Part[] }) {
  const restKcal = rest.reduce((s, p) => s + p.kcal, 0);
  const movingKcal = moving.reduce((s, p) => s + p.kcal, 0);
  const label = [...rest, ...moving].map((p) => `${p.label} ${kcal(p.kcal)}`).join("、");
  return (
    <div className="meal-energy__maint" role="img" aria-label={`維持カロリーの内訳: ${label}。生活と歩行の間が運動の境目`}>
      <div className="meal-energy__maint-bar">
        <div className="meal-energy__maint-group" style={{ flexGrow: restKcal }}>
          <Segments parts={rest} />
        </div>
        <span className="meal-energy__maint-cut" />
        {movingKcal > 0 && (
          <div className="meal-energy__maint-group" style={{ flexGrow: movingKcal }}>
            <Segments parts={moving} />
          </div>
        )}
      </div>
      <div className="meal-energy__maint-brackets" aria-hidden="true">
        <span className="meal-energy__bracket" style={{ flexGrow: restKcal }}>
          <span className="meal-energy__bracket-label">運動しない日</span>
        </span>
        <span className="meal-energy__maint-cut meal-energy__maint-cut--gap" />
        {movingKcal > 0 && (
          <span className="meal-energy__bracket meal-energy__bracket--moving" style={{ flexGrow: movingKcal }}>
            <span className="meal-energy__bracket-label">運動</span>
          </span>
        )}
      </div>
    </div>
  );
}

export function EnergyPanel({
  energy,
  apiFetch,
  featureId,
  personId,
  date,
  today,
  goalHref,
  weightHref,
}: Pick<FeatureScreenProps, "apiFetch"> & {
  energy: Energy;
  featureId: string;
  personId: number;
  date: string;
  today: string;
  goalHref: string;
  weightHref: string;
}) {
  const [busy, setBusy] = useState(false);
  const state = energy.state;
  const isToday = date === today;
  const day = isToday ? "今日" : "この日";
  const settingsHref = `${featureSettingsPath(featureId)}#meal-mets`;

  const toggleExercise = async () => {
    if (!state) return;
    setBusy(true);
    try {
      const response = await apiFetch("/exercise", { method: "PUT", body: JSON.stringify({ personId, date, done: !state.exercised }) });
      energy.setState((await response.json()) as EnergyState);
      energy.setError(null);
    } catch (e) {
      energy.setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const exercised = !!state?.exercised;
  // 筋トレ記録のある日は、「した」の印を変えても消費カロリーは変わらないので、押せなくする(2026-12-16)
  const fromTraining = !!state?.exercise.fromTraining;
  const band = (
    <section className="meal-slot meal-slot--exercise" aria-label="筋トレ">
      <div className="meal-slot__band">
        <DumbbellIcon />
        <h2 className="meal-slot__title">筋トレ</h2>
        <span className="meal-slot__count">{fromTraining ? `${day}は筋トレした(筋トレ記録)` : exercised ? `${day}は筋トレした` : ""}</span>
        <button
          type="button"
          className={exercised ? "meal-slot__record meal-slot__record--on" : "meal-slot__record"}
          aria-pressed={exercised}
          aria-label={`${day}に筋トレした`}
          disabled={!state || busy || fromTraining}
          onClick={() => void toggleExercise()}
        >
          {exercised ? "✓ した" : "した"}
        </button>
        <span className="meal-slot__kcal">{exercised && state?.exercise.kcal != null ? `${kcal(state.exercise.kcal)}kcal` : ""}</span>
      </div>
      {exercised && state && (
        // 筋トレの消費カロリーの中身(時間・メッツ・計算式)を、帯のすぐ下に出す(2026-12-16 ユーザー依頼)
        <p className="meal-slot__formula">
          {fromTraining ? `筋トレ記録: ${Math.round(state.exercise.minutes)}分・${state.exercise.mets.toFixed(2)} メッツ` : `${state.exercise.minutesRecorded ? "記録" : "一律"} ${Math.round(state.exercise.minutes)}分・${state.exercise.mets} メッツ`}
          <br />({state.exercise.mets.toFixed(2)} − 1) × {hours(state.exercise.minutes)} × {state.weight !== null ? `${state.weight} kg` : "体重"}
          {state.exercise.kcal !== null ? ` = ${kcal(state.exercise.kcal)} kcal` : ""}
        </p>
      )}
    </section>
  );

  if (!state)
    return (
      <>
        {band}
        {energy.error ? (
          <p className="meal-error">消費カロリーを読み込めませんでした: {energy.error}</p>
        ) : (
          <section className="panel meal-energy meal-energy--loading" aria-busy="true" />
        )}
      </>
    );

  const level = ACTIVITY_LEVELS.find((l) => l.id === state.activityLevel)!;
  const a = state.activity;
  const measured = state.measured;
  const ex = state.exercise;
  const base = state.base;
  const bmrKcal = state.bmr.kcal;

  const measuredMissing =
    measured.status === "too_few_records"
      ? `食事の記録が ${measured.needed} 日分たまると出ます(いま ${measured.recordedDays} 日)`
      : measured.status === "too_few_weights"
        ? "体重の記録が足りません(7日以上あけて2日分以上)"
        : "体重を記録すると出ます";

  const rest = base.status === "ok" ? baseParts(state, base.kcal) : [];
  const moving: Part[] =
    base.status === "ok"
      ? [
          { key: "walk", label: "歩行", kcal: base.walkAvg },
          {
            key: "exercise",
            label: "筋トレ",
            kcal: base.exerciseAvg,
            note: base.exerciseDays > 0 && ex.kcal !== null ? `(週${(base.exerciseDays / 4).toFixed(1)}回 × ${kcal(ex.kcal)})` : undefined,
          },
        ]
      : [];

  const preset = EXERCISE_METS_PRESETS.find((p) => p.mets === ex.mets);

  return (
    <>
      {band}
      <section className="panel meal-energy" aria-label="維持カロリー">
        <h2 className="meal-energy__title">維持カロリー</h2>
        <p className="meal-energy__lead">これを食べると体重が変わらない量(1日あたり)</p>
        {energy.error && <p className="meal-error">{energy.error}</p>}
        {base.status === "ok" && measured.status === "ok" ? (
          <>
            <div className="meal-energy__stats">
              <div>
                <span>運動しない日</span>
                <strong>
                  {kcal(base.kcal)}
                  <small> kcal</small>
                </strong>
              </div>
              <div>
                <span>運動込み(4週の平均)</span>
                <strong>
                  {kcal(measured.kcal)}
                  <small> kcal</small>
                </strong>
              </div>
            </div>
            <MaintenanceBar rest={rest} moving={moving} />
            <Legend parts={[...rest, ...moving]} />
          </>
        ) : (
          <p className="meal-energy__missing">
            {state.maintenance !== null ? (
              <>
                標準的な維持カロリー <b>{kcal(state.maintenance)} kcal</b>(基礎代謝 × {state.activityFactor}・活動レベル「{level.label}」)。
              </>
            ) : null}
            記録から出す値は、{measuredMissing}
          </p>
        )}

        <div className="meal-energy__foot">
          <p>
            筋トレ1回 {ex.kcal !== null ? `${kcal(ex.kcal)} kcal` : ""} = ({ex.mets} メッツ − 1) × {hours(ex.minutes)} ×{" "}
            {state.weight !== null ? `${state.weight} kg` : "体重(記録すると出ます)"} ・ <Link href={settingsHref}>メッツを変える</Link>
          </p>
          <details className="meal-energy__more">
            <summary>くわしく</summary>
            <dl>
              <Detail label="運動込み(実測)">
                {measured.status === "ok" ? (
                  <>
                    食事と体重の記録から出した、昨日までの4週の1日の平均。食べた量の平均 {kcal(measured.avgIntake)} kcal、体重の傾き 1週間で{" "}
                    {sign(measured.kgPerWeek)}
                    {Math.abs(measured.kgPerWeek)} kg{measured.lowAccuracy ? "。記録のない日が多く、精度が低め" : ""}(
                    <Link href={weightHref}>体重とグラフ</Link>)
                  </>
                ) : (
                  measuredMissing
                )}
              </Detail>
              <Detail label="運動しない日">
                {base.status === "ok"
                  ? `運動込み − 4週の歩行の平均 ${kcal(base.walkAvg)} − 4週の筋トレの平均 ${kcal(base.exerciseAvg)}(4週で${base.exerciseDays}回)${base.stepsDays === 0 ? "。歩数が届いていないので、歩行の分は引いていません" : ""}`
                  : "運動込みの値が出ると出ます"}
              </Detail>
              <Detail label="筋トレ">
                {preset ? `${preset.label}。` : ""}
                (メッツ − 1) × 時間 × 体重。座って休んでいるときの1メッツ分は「運動しない日」に入っているので除いています。
                {ex.fromTraining
                  ? `時間とメッツは、筋トレ記録のその日の記録から(メッツはベンチプレス・スクワット・デッドリフトが 5.0、ほかが 3.5 の、時間で重みをつけた平均)。`
                  : ex.minutesRecorded
                    ? "時間はその日の記録から。"
                    : "筋トレ記録が無い日は、一律 1.5 時間で数えます。"}
                {ex.metsIsDefault ? "メッツは標準の値です。" : ""}
              </Detail>
              <Detail label="歩行">
                {state.walking && a?.steps != null ? (
                  `${day}の${steps(a.steps)}歩(約${state.walking.minutes}分)で +${kcal(state.walking.kcal)} kcal。`
                ) : state.receivesSteps ? (
                  <>
                    {day}の歩数はまだ届いていません(<Link href={featureSettingsPath(featureId)}>ショートカットの設定</Link>)。
                  </>
                ) : (
                  "ログインのない家族は、歩数を受け取れません。"
                )}
                1,000歩 ≒ {MINUTES_PER_1000_STEPS}分・{WALKING_METS}メッツ(「健康づくりのための身体活動・運動ガイド2023」)から、休んでいるときの1メッツ分を除いた
                {WALKING_EXTRA_METS}メッツ × 時間 × 体重。
                {[
                  a?.distanceKm != null ? `${a.distanceKm.toFixed(1)} km` : null,
                  a?.activeKcal != null ? `アクティブエネルギー ${kcal(a.activeKcal)} kcal(計算には使っていません)` : null,
                  state.stepsAvg7 !== null ? `前の7日の平均 ${steps(state.stepsAvg7)} 歩` : null,
                ]
                  .filter(Boolean)
                  .join(" ・ ")}
              </Detail>
              <Detail label="基礎代謝">
                {bmrKcal !== null ? (
                  <>
                    {kcal(bmrKcal)} kcal({FORMULA_LABELS[state.bmr.formula]}・体重 {state.weight} kg)。
                    {state.maintenance !== null
                      ? `参考の標準的な維持カロリーは ${kcal(state.maintenance)} kcal(基礎代謝 × ${state.activityFactor}・活動レベル「${level.label}」)。`
                      : "18歳未満は係数が別なので、標準的な維持カロリーは出しません。"}
                    <Link href={goalHref}>体のデータ・活動レベルを変える</Link>
                  </>
                ) : (
                  <>
                    {state.bmr.missing.join("・")}が要ります(<Link href={goalHref}>目標の画面で入れる</Link>)。基礎代謝が無いときは、「基礎代謝+生活」を1本で出します
                  </>
                )}
              </Detail>
            </dl>
          </details>
        </div>
      </section>
    </>
  );
}
