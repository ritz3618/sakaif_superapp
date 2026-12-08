/**
 * 1日の画面の「消費カロリーの目安」(「体重とグラフ」の上。ユーザー指定 2026-12-09)。
 * - 推定基礎代謝: 式から出した値(記録からの実測は含まない)
 * - 推定維持カロリー: 推定基礎代謝 × 身体活動レベル(目標の画面の「体のデータ」で選ぶ)
 * - 歩行による推定消費カロリー: その日の歩数から(3 メッツ・1,000 歩 ≒ 10 分。維持カロリーの内訳の目安で、足し算はしない)
 * - 歩数など(実測): iPhone のヘルスケアからショートカットで受け取った値
 * - 記録からの実測: 食事と体重の記録から出した推定消費カロリー(昨日までの4週)
 * - 目標との差: 目標カロリー − 推定維持カロリー(1週間の体重の変化の目安も出す)
 */
import { useEffect, useState } from "react";
import { featureSettingsPath } from "../../../core/shared/feature";
import { Link, type FeatureScreenProps } from "../../../core/web/feature-api";
import { ACTIVITY_LEVELS, MINUTES_PER_1000_STEPS, WALKING_METS } from "../shared/activity";
import { KCAL_PER_KG } from "../shared/analysis";
import type { EnergyState } from "../shared/types";
import { errorText, kcal } from "./format";

const FORMULA_LABELS = { mifflin: "ミフリン・セントジョー式", katch: "カッチ・マッカードル式" } as const;

function steps(n: number): string {
  return n.toLocaleString("ja-JP");
}

function time(iso: string): string {
  return new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
}

function Row({ label, value, note }: { label: string; value: string; note?: string }) {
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

export function EnergyPanel({
  apiFetch,
  featureId,
  personId,
  date,
  goalHref,
  weightHref,
}: Pick<FeatureScreenProps, "apiFetch"> & { featureId: string; personId: number; date: string; goalHref: string; weightHref: string }) {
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

  if (error) return <p className="meal-error">消費カロリーの目安を読み込めませんでした: {error}</p>;
  // 前の人・日の値は出さない(読み込みが終わるまで、場所だけ取る)
  if (!state || state.personId !== personId || state.date !== date) return <section className="panel meal-energy meal-energy--loading" aria-busy="true" />;

  const level = ACTIVITY_LEVELS.find((l) => l.id === state.activityLevel)!;
  const a = state.activity;
  const gap = state.goalKcal !== null && state.maintenance !== null ? state.goalKcal - state.maintenance : null;
  const measured = state.measured;
  return (
    <section className="panel meal-energy" aria-label="消費カロリーの目安">
      <h2 className="meal-energy__title">消費カロリーの目安</h2>
      <dl className="meal-energy__list">
        {state.bmr.kcal !== null ? (
          <Row label="推定基礎代謝" value={`${kcal(state.bmr.kcal)} kcal`} note={`${FORMULA_LABELS[state.bmr.formula]}・体重 ${state.weight} kg`} />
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
        {state.maintenance !== null ? (
          <Row
            label="推定維持カロリー"
            value={`${kcal(state.maintenance)} kcal`}
            note={`基礎代謝 × ${state.activityFactor?.toFixed(2)}(身体活動レベル「${level.label}」)`}
          />
        ) : (
          state.bmr.kcal !== null && (
            <Row label="推定維持カロリー" value="—" note="18歳未満は、食事摂取基準の値が別なので出しません" />
          )
        )}
        {gap !== null && (
          <Row
            label="目標との差"
            value={`${gap > 0 ? "+" : gap < 0 ? "−" : "±"}${kcal(Math.abs(gap))} kcal/日`}
            note={`このまま続けると、1週間で ${gap > 0 ? "+" : gap < 0 ? "−" : "±"}${(Math.abs(gap * 7) / KCAL_PER_KG).toFixed(1)} kg の目安`}
          />
        )}
        {state.walking && a?.steps != null && (
          <Row
            label="歩行による推定消費"
            value={`${kcal(state.walking.kcal)} kcal`}
            note={`${steps(a.steps)}歩 ≒ ${state.walking.minutes}分 × ${WALKING_METS}メッツ(維持カロリーの内訳の目安)`}
          />
        )}
        {a ? (
          <Row
            label="歩数(実測)"
            value={a.steps != null ? `${steps(a.steps)} 歩` : "—"}
            note={[
              a.distanceKm != null ? `${a.distanceKm.toFixed(1)} km` : null,
              a.activeKcal != null ? `アクティブエネルギー ${kcal(a.activeKcal)} kcal` : null,
              state.stepsAvg7 !== null ? `前の7日の平均 ${steps(state.stepsAvg7)} 歩` : null,
              `${time(a.updatedAt)}に受け取り`,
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
                    この日の歩数はまだ届いていません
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
        <div className="meal-energy__row">
          <dt>記録からの実測</dt>
          <dd>
            {measured.status === "ok" ? (
              <>
                <strong>{kcal(measured.kcal)} kcal</strong>
                <small>
                  昨日までの4週の食事と体重から{measured.lowAccuracy ? "(記録のない日が多く、精度が低め)" : ""} ・ <Link href={weightHref}>くわしく</Link>
                </small>
              </>
            ) : (
              <small>
                {measured.status === "too_few_records"
                  ? `食事の記録が ${measured.needed} 日分たまると出ます(いま ${measured.recordedDays} 日)`
                  : "体重の記録が足りません(7日以上あけて2日分以上)"}
              </small>
            )}
          </dd>
        </div>
      </dl>
      <p className="note meal-energy__foot">
        推定は、基礎代謝の式と「日本人の食事摂取基準(2025年版)」の身体活動レベル、「健康づくりのための身体活動・運動ガイド2023」(歩行 {WALKING_METS}メッツ・1,000歩 ≒ {MINUTES_PER_1000_STEPS}
        分)から出した目安です。個人差が大きいので、記録からの実測と見比べてください。
      </p>
    </section>
  );
}
