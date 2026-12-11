/**
 * 1日の画面の「筋トレ」の帯と「消費カロリー」(「体重とグラフ」の上)。2026-12-11 に作り直した(ユーザー指定)。
 *
 * 筋トレの帯: 食事の区分と同じ形の帯で、その日に筋トレしたかの印を付ける・外す(印の効き目が、すぐ下に出る)。
 * 消費カロリー(上から):
 *   1. その日: 食べた量 − 使った量(見込み)を大きく。毎日この差なら1週間で何 kg のペースか。
 *      「食べた」「使った」の2本の帯。「使った」は 基礎代謝・生活・歩行・筋トレ の内訳。
 *   2. 維持カロリー: 運動しない日(基礎代謝 + 生活)と、運動込み(食事と体重の4週の記録から出した実測)。
 *   3. 筋トレ1回の式(メッツ・時間・体重。メッツは設定で変える)と、くわしい値(畳んでおく)。
 * 計算は shared/energy.ts。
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

function monthDay(date: string): string {
  const [, m, d] = date.split("-").map(Number);
  return `${m}/${d}`;
}

type Part = { key: "bmr" | "life" | "walk" | "exercise"; label: string; kcal: number; note?: string };

/** 「食べた」「使った」の2本の帯。長いほうを幅いっぱいにする */
function Bars({ intake, parts }: { intake: number | null; parts: Part[] }) {
  const used = parts.reduce((s, p) => s + p.kcal, 0);
  const max = Math.max(intake ?? 0, used, 1);
  return (
    <div className="meal-energy__bars">
      {intake !== null && (
        <div className="meal-energy__bar-row">
          <span className="meal-energy__bar-label">食べた</span>
          <div className="meal-energy__bar-track">
            <div className="meal-energy__bar meal-energy__bar--intake" style={{ width: `${(intake / max) * 100}%` }} />
          </div>
          <span className="meal-energy__bar-value">{kcal(intake)}</span>
        </div>
      )}
      <div className="meal-energy__bar-row">
        <span className="meal-energy__bar-label">使った</span>
        <div className="meal-energy__bar-track">
          <div
            className="meal-energy__bar"
            style={{ width: `${(used / max) * 100}%` }}
            role="img"
            aria-label={parts.map((p) => `${p.label} ${kcal(p.kcal)} kcal`).join("、")}
          >
            {parts
              .filter((p) => p.kcal > 0)
              .map((p) => (
                <span key={p.key} className={`meal-energy__seg meal-energy__seg--${p.key}`} style={{ flexGrow: p.kcal }} />
              ))}
          </div>
        </div>
        <span className="meal-energy__bar-value">{kcal(used)}</span>
      </div>
      <ul className="meal-energy__legend">
        {parts
          .filter((p) => p.kcal > 0 || p.key === "bmr" || p.key === "life")
          .map((p) => (
            <li key={p.key}>
              <span className={`meal-energy__dot meal-energy__seg--${p.key}`} aria-hidden="true" />
              {p.label} <strong>{kcal(p.kcal)}</strong>
              {p.note && <span>{p.note}</span>}
            </li>
          ))}
      </ul>
    </div>
  );
}

function Box({ label, value, note }: { label: string; value: number; note: ReactNode }) {
  return (
    <div className="meal-energy__box">
      <span className="meal-energy__box-label">{label}</span>
      <strong className="meal-energy__box-value">
        {kcal(value)}
        <small> kcal</small>
      </strong>
      <small className="meal-energy__box-note">{note}</small>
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
  const settingsHref = `${featureSettingsPath(featureId)}#meal-mets`;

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
  const band = (
    <section className="meal-slot meal-slot--exercise" aria-label="筋トレ">
      <div className="meal-slot__band">
        <DumbbellIcon />
        <h2 className="meal-slot__title">筋トレ</h2>
        <span className="meal-slot__count">{exercised ? `${day}は筋トレした` : ""}</span>
        <button
          type="button"
          className={exercised ? "meal-slot__record meal-slot__record--on" : "meal-slot__record"}
          aria-pressed={exercised}
          aria-label={`${day}に筋トレした`}
          disabled={!ready || busy}
          onClick={() => void toggleExercise()}
        >
          {exercised ? "✓ した" : "した"}
        </button>
        <span className="meal-slot__kcal">{exercised && state.exercise.kcal !== null ? `${kcal(state.exercise.kcal)}kcal` : ""}</span>
      </div>
    </section>
  );

  if (error && !state) return <p className="meal-error">消費カロリーを読み込めませんでした: {error}</p>;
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
  const est = state.dayEstimate;
  const bmrKcal = state.bmr.kcal;
  // 基礎代謝が、運動しない日の維持カロリーより大きいとき(記録が少ない・式が合わない)は、分けずに1本で出す
  const splitBmr = bmrKcal !== null && base.status === "ok" && bmrKcal <= base.kcal;

  // 1. その日: 食べた − 使った
  const walkNote = a?.steps != null ? `(${steps(a.steps)}歩)` : undefined;
  const parts: Part[] =
    est !== null
      ? [
          ...(splitBmr
            ? [
                { key: "bmr" as const, label: "基礎代謝", kcal: bmrKcal! },
                { key: "life" as const, label: "生活", kcal: est.base - bmrKcal! },
              ]
            : [{ key: "life" as const, label: "基礎代謝+生活", kcal: est.base }]),
          { key: "walk", label: "歩行", kcal: est.walking, note: walkNote },
          { key: "exercise", label: "筋トレ", kcal: est.exercise },
        ]
      : [];
  const ate = state.intake !== null && state.intake > 0 ? state.intake : null;
  const diff = est !== null && ate !== null ? ate - est.kcal : null;
  const goalGap = est !== null && state.goalKcal !== null ? state.goalKcal - est.kcal : null;

  const measuredMissing =
    measured.status === "too_few_records"
      ? `食事の記録が ${measured.needed} 日分たまると出ます(いま ${measured.recordedDays} 日)`
      : measured.status === "too_few_weights"
        ? "体重の記録が足りません(7日以上あけて2日分以上)"
        : null;

  const todayNote = [
    est !== null ? `「使った」は${day}1日分の見込み` : null,
    isToday ? (a ? `歩数は ${time(a.updatedAt)} に届いた分まで` : state.receivesSteps ? "歩数はまだ届いていません" : null) : null,
    ate === null && state.intake !== null ? `${day}の食事の記録はまだありません` : null,
  ]
    .filter(Boolean)
    .join("。");

  const preset = EXERCISE_METS_PRESETS.find((p) => p.mets === ex.mets);

  return (
    <>
      {band}
      <section className="panel meal-energy" aria-label="消費カロリー">
        <h2 className="meal-energy__title">消費カロリー</h2>
        {error && <p className="meal-error">{error}</p>}

        {/* 1. その日 */}
        <p className="meal-energy__day">
          {day}({monthDay(date)}
          {state.exercised ? "・筋トレした日" : ""})
        </p>
        {diff !== null && (
          <div className="meal-energy__diff">
            <strong className={diff < 0 ? "meal-energy__diff-value meal-energy__diff-value--less" : "meal-energy__diff-value meal-energy__diff-value--more"}>
              {signed(diff)}
              <small> kcal</small>
            </strong>
            <span className="meal-energy__pace">1週間で {weeklyKg(diff)} kg ペース</span>
          </div>
        )}
        {est !== null ? (
          <Bars intake={ate} parts={parts} />
        ) : (
          <p className="meal-energy__missing">
            {measuredMissing ?? "体重の記録が無いので出せません"}
            {state.maintenance !== null ? "。それまでは下の標準的な維持カロリーを参考に" : ""}
            {ate !== null ? `(${day}食べた量 ${kcal(ate)} kcal)` : ""}
          </p>
        )}
        {todayNote && <p className="meal-energy__note">{todayNote}。</p>}
        {goalGap !== null && (
          <p className="meal-energy__note">
            目標 {kcal(state.goalKcal!)} kcal どおり食べると {signed(goalGap)} kcal(1週間で {weeklyKg(goalGap)} kg)
          </p>
        )}

        {/* 2. 維持カロリー */}
        <h3 className="meal-energy__sub">維持カロリー(これを食べると体重が変わらない量)</h3>
        {base.status === "ok" && measured.status === "ok" ? (
          <div className="meal-energy__boxes">
            <Box
              label="運動しない日"
              value={base.kcal}
              note={splitBmr ? `基礎代謝 ${kcal(bmrKcal!)} + 生活 ${kcal(base.kcal - bmrKcal!)}` : "基礎代謝 + 生活"}
            />
            <Box
              label="運動込み(4週の平均)"
              value={measured.kcal}
              note={
                <>
                  + 歩行 {kcal(base.walkAvg)} + 筋トレ {kcal(base.exerciseAvg)}
                  {base.exerciseDays > 0 && ex.kcal !== null && (
                    <>
                      <br />
                      (週{(base.exerciseDays / 4).toFixed(1)}回 × {kcal(ex.kcal)})
                    </>
                  )}
                </>
              }
            />
          </div>
        ) : (
          <p className="meal-energy__missing">
            {state.maintenance !== null ? (
              <>
                標準的な維持カロリー <b>{kcal(state.maintenance)} kcal</b>(基礎代謝 × {state.activityFactor}・活動レベル「{level.label}」)。
              </>
            ) : null}
            記録から出す値は、{measuredMissing ?? "体重を記録すると出ます"}
          </p>
        )}

        {/* 3. 筋トレ1回の式・くわしく */}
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
                {ex.minutesRecorded ? "時間はその日の記録から。" : "時間の記録が無い日は、一律 1.5 時間で数えます。"}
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
                {a
                  ? [
                      a.distanceKm != null ? `${a.distanceKm.toFixed(1)} km` : null,
                      a.activeKcal != null ? `アクティブエネルギー ${kcal(a.activeKcal)} kcal(計算には使っていません)` : null,
                      state.stepsAvg7 !== null ? `前の7日の平均 ${steps(state.stepsAvg7)} 歩` : null,
                    ]
                      .filter(Boolean)
                      .join(" ・ ")
                  : state.stepsAvg7 !== null
                    ? `前の7日の平均 ${steps(state.stepsAvg7)} 歩`
                    : ""}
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
