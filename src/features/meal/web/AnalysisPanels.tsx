/**
 * 体重とグラフの画面の、分析(第二段階。引き継ぎメモ 13-6、ユーザー決定 2026-12-08)。
 * 推定維持カロリー(記録から出す実測。2026-12-09 に「推定消費カロリー」から名前を変えた。期間 2・4・8週、初期値4週)・基礎代謝・体重予測(目安)・週平均・先週のふりかえり。
 */
import { useEffect, useState } from "react";
import { Link, LineChart, type FeatureScreenProps } from "../../../core/web/feature-api";
import { DEFAULT_TDEE_PERIOD, TDEE_PERIODS } from "../shared/analysis";
import type { Analysis, Prediction, WeekSummary } from "../shared/types";
import { WeeklyReviewPanel } from "./DayPlan";
import { errorText, kcal } from "./format";

const md = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
const ymd = (date: string) => `${date.slice(0, 4)}年${Number(date.slice(5, 7))}月${Number(date.slice(8, 10))}日`;
const kg1 = (v: number) => (Math.round(v * 10) / 10).toFixed(1);
const signed = (v: number, digits = 1) => `${v > 0 ? "+" : v < 0 ? "−" : "±"}${Math.abs(v).toFixed(digits)}`;

function Tdee({ analysis }: { analysis: Analysis }) {
  const t = analysis.tdee;
  if (t.status === "too_few_records") {
    return <p className="note">食事の記録が {t.needed} 日分たまると出します(この期間は {t.recordedDays} 日)。</p>;
  }
  if (t.status === "too_few_weights") return <p className="note">この期間の体重が足りません(7日以上あけて、2日分以上の記録が要ります)。</p>;
  return (
    <>
      <p className="meal-analysis__big">
        {kcal(t.kcal)} <span>kcal/日</span>
      </p>
      <p className="note">
        平均摂取 {kcal(t.avgIntake)} kcal ・ 体重 {signed(t.kgPerWeek, 2)} kg/週 ・ 記録のあった日 {Math.round(t.coverage * 100)}%
      </p>
      {t.lowAccuracy && <p className="meal-warning">記録のない日が多いため、精度が低めです(記録のあった日だけの平均で計算しています)。</p>}
    </>
  );
}

function PredictionView({ prediction, goalHref }: { prediction: Prediction; goalHref: string }) {
  const [selected, setSelected] = useState<number | null>(null);
  const last = prediction.points.at(-1)!;
  let target: string;
  switch (prediction.direction) {
    case "toward":
      target = `目標体重 ${kg1(prediction.targetWeight!)} kg に届くのは ${ymd(prediction.targetDate!)}ごろ`;
      break;
    case "reached":
      target = `目標体重 ${kg1(prediction.targetWeight!)} kg に届いています`;
      break;
    case "flat":
      target = `今のペースでは、体重はほとんど変わりません(目標体重 ${kg1(prediction.targetWeight!)} kg)`;
      break;
    case "away":
      target = `今のペースでは、目標体重 ${kg1(prediction.targetWeight!)} kg に近づきません`;
      break;
    default:
      target = "";
  }
  return (
    <>
      <p className="note">
        昨日までの7日の平均摂取 {kcal(prediction.recentIntake)} kcal のまま続けると、1週間で {signed(prediction.kgPerDay * 7, 2)} kg。
        90日後は {kg1(last.kg)} kg の目安です。
      </p>
      {target ? (
        <p className="meal-analysis__target">{target}</p>
      ) : (
        <p className="note">
          <Link href={goalHref}>目標の画面</Link>で目標体重を入れると、届く時期の目安を出します。
        </p>
      )}
      {prediction.bodyFat && (
        <p className="note">
          体脂肪率 {prediction.bodyFat.current}% → 目標 {prediction.bodyFat.target}%:{" "}
          {prediction.bodyFat.date ? `${ymd(prediction.bodyFat.date)}ごろ` : "今のペースでは届きません"}(減った体重はすべて脂肪とみなした目安)
        </p>
      )}
      <LineChart
        title="体重の予測(kg。目安)"
        labels={prediction.points.map((p) => md(p.date))}
        points={prediction.points.map((p, i) => ({ x: i + 0.5, y: p.kg }))}
        format={kg1}
        valueAt={(i) => {
          const p = prediction.points[i];
          return p ? `${md(p.date)} ${kg1(p.kg)} kg` : null;
        }}
        selected={selected}
        onSelect={setSelected}
      />
      <p className="note">体重が減ると消費カロリーも下がるので、実際はこの線よりゆっくりになりがちです。</p>
    </>
  );
}

function WeekTable({ weeks }: { weeks: readonly WeekSummary[] }) {
  return (
    <div className="meal-weeks">
      <table>
        <thead>
          <tr>
            <th scope="col">週</th>
            <th scope="col">平均 / 目標(kcal)</th>
            <th scope="col">PFC達成</th>
            <th scope="col">体重</th>
          </tr>
        </thead>
        <tbody>
          {weeks.map((w, i) => (
            <tr key={w.start}>
              <th scope="row">
                {md(w.start)}〜{i === 0 ? "(今週)" : ""}
              </th>
              <td>
                {w.avgIntake ? kcal(w.avgIntake.kcal) : "−"} / {w.avgGoal ? kcal(w.avgGoal.kcal) : "−"}
                {w.recordedDays > 0 && <span className="meal-weeks__sub">{w.recordedDays}日記録</span>}
              </td>
              <td>{w.judgedDays > 0 ? `${w.achievedDays}/${w.judgedDays}日` : "−"}</td>
              <td>{w.weightChange !== null ? `${signed(w.weightChange)} kg` : "−"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="note">平均は、記録のあった日だけの平均です(今日はまだ途中なので数えません)。PFC達成は、P・F・C がすべて達成の日数(切れ食いの日は数えません)。体重は1週間あたりの変化。</p>
    </div>
  );
}

export function AnalysisPanels({ apiFetch, personId, goalHref }: Pick<FeatureScreenProps, "apiFetch"> & { personId: number; goalHref: string }) {
  const [period, setPeriod] = useState<number>(DEFAULT_TDEE_PERIOD);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const response = await apiFetch(`/analysis?person=${personId}&period=${period}`);
        const next = (await response.json()) as Analysis;
        if (alive) {
          setAnalysis(next);
          setError(null);
        }
      } catch (e) {
        if (alive) setError(errorText(e));
      }
    })();
    return () => {
      alive = false;
    };
  }, [apiFetch, personId, period]);

  if (!analysis) return error ? <p className="message message--error">{error}</p> : <p className="note">分析を読み込み中…</p>;
  const bmr = analysis.bmr;
  return (
    <>
      {analysis.review && <WeeklyReviewPanel lines={analysis.review.lines} />}
      <section className="panel meal-analysis">
        <h2 className="meal-label">推定維持カロリー(記録から)</h2>
        <div className="meal-segment" role="tablist" aria-label="計算の期間">
          {TDEE_PERIODS.map((p) => (
            <button
              key={p}
              type="button"
              role="tab"
              aria-selected={period === p}
              className={period === p ? "meal-segment__item meal-segment__item--on" : "meal-segment__item"}
              onClick={() => setPeriod(p)}
            >
              {p / 7}週間
            </button>
          ))}
        </div>
        <Tdee analysis={analysis} />
        <p className="note">平均摂取カロリー −(体重の変化 × 7,200 kcal/kg)。体重の変化は、期間中の毎日の体重に引いた直線の傾きです。</p>
        <h3 className="meal-label">基礎代謝({bmr.formula === "katch" ? "カッチ・マッカードル式" : "ミフリン・セントジョー式"})</h3>
        {bmr.kcal !== null ? (
          <p className="meal-analysis__big">
            {kcal(bmr.kcal)} <span>kcal/日</span>
          </p>
        ) : (
          <p className="note">
            {bmr.missing.join("・")}が要ります(<Link href={goalHref}>目標の画面</Link>の下で入れられます)。
          </p>
        )}
      </section>
      <section className="panel meal-analysis">
        <h2 className="meal-label">体重の予測(今の食べ方のまま)</h2>
        {analysis.prediction ? (
          <PredictionView prediction={analysis.prediction} goalHref={goalHref} />
        ) : (
          <p className="note">推定維持カロリーが出せるようになると、予測を出します。</p>
        )}
      </section>
      <section className="panel meal-analysis">
        <h2 className="meal-label">週平均</h2>
        <WeekTable weeks={analysis.weeks} />
      </section>
    </>
  );
}
