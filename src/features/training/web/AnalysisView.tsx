/**
 * 分析の画面(段階6・7。2026-12-17 PR #91。見せ方は Claude の判断)。/training/analysis/
 * - 期分けと大会: 今の期(何週目か)と大会までの日数。期分けの追加・削除と、大会の日・大会名・場所(名前と場所は 2026-12-21)
 * - 指標: 今月とこれまでの負荷量(さぶろー何頭分。富士山換算は PR #92 でやめた)、今月の自己ベストの更新、週の目標の達成
 * - 減量中の筋力低下: 減量前の4週より、直近2週の推定1RM が5%以上落ちた種目
 * - どんなトレーニングで伸びるか: 4週ごとのやり方(横)と、次の4週の推定1RM の伸び(縦)の散布図。色は期(減量・増量など)
 */
import { useEffect, useState } from "react";
import { Link } from "../../../core/web/feature-api";
import {
  CONTEST_NAME_MAX,
  CONTEST_PLACE_MAX,
  PHASE_KINDS,
  PHASE_LABELS,
  phaseText,
  saburoLabel,
  trendSlope,
  type PhaseKind,
  type PhaseTone,
  type ScatterPoint,
} from "../shared/analysis";
import { DEFAULT_CATALOG, type Catalog } from "../shared/catalog";
import type { AnalysisState, PhaseInfo } from "../shared/types";
import { useCatalog } from "./catalog";
import { dateLabel, tons } from "./format";
import { isSelfSelected } from "./person";

type ApiFetch = (path: string, init?: RequestInit) => Promise<Response>;

/** 今の期の文(ホームでも使う。ウィジェットと同じ文にするため shared に移した。2026-12-21) */
export { phaseText };

function PhasePanel({ state, onChange }: { state: AnalysisState; onChange(path: string, body: unknown): void }) {
  const [start, setStart] = useState(state.today);
  const [kind, setKind] = useState<PhaseKind>("cut");
  const [contest, setContest] = useState(state.phase.contest ?? "");
  const [contestName, setContestName] = useState(state.phase.contestName ?? "");
  const [contestPlace, setContestPlace] = useState(state.phase.contestPlace ?? "");
  const now = phaseText(state.phase);
  return (
    <section className="training-panel" aria-label="期分けと大会">
      <h3>期分けと大会</h3>
      <div className="training-phase__now">
        <strong>{now ?? "期分けなし"}</strong>
        {state.phase.daysToContest !== null && (
          <span className="training-phase__count">
            {state.phase.contestName || "大会"}まで <b>{state.phase.daysToContest}</b>日
          </span>
        )}
      </div>
      {state.phase.inferred && <p className="note">期分けが無い期間は、サカミルの体重の変わり方(4週間)から、減量・増量・維持を推定します。</p>}
      {state.phases.length > 0 && (
        <ul className="training-phase__list">
          {[...state.phases].reverse().map((p) => (
            <li key={p.start}>
              <span className={`training-tone training-tone--${p.kind}`} aria-hidden="true" />
              <span>
                {dateLabel(p.start, true)}〜 {PHASE_LABELS[p.kind]}
              </span>
              <button type="button" className="button--secondary button--small" onClick={() => onChange("/phases", { start: p.start, kind: null })}>
                消す
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="training-phase__form">
        <input type="date" value={start} aria-label="始まる日" onChange={(e) => setStart(e.target.value)} />
        <select value={kind} aria-label="期" onChange={(e) => setKind(e.target.value as PhaseKind)}>
          {PHASE_KINDS.map((k) => (
            <option key={k} value={k}>
              {PHASE_LABELS[k]}
            </option>
          ))}
        </select>
        <button type="button" className="button--small" disabled={!start} onClick={() => onChange("/phases", { start, kind })}>
          足す
        </button>
      </div>
      {/* 大会名と場所(2026-12-21 ユーザー依頼。ウィジェットの1行に「〇〇まであと140日(5月10日)@場所」と出る) */}
      <div className="training-phase__contest-form">
        <label className="training-phase__contest">
          大会名
          <input type="text" value={contestName} maxLength={CONTEST_NAME_MAX} placeholder="例: 〇〇クラシック" onChange={(e) => setContestName(e.target.value)} />
        </label>
        <label className="training-phase__contest">
          大会の日
          <input type="date" value={contest} onChange={(e) => setContest(e.target.value)} />
        </label>
        <label className="training-phase__contest">
          場所
          <input type="text" value={contestPlace} maxLength={CONTEST_PLACE_MAX} placeholder="例: 〇〇市民会館" onChange={(e) => setContestPlace(e.target.value)} />
        </label>
        <button
          type="button"
          className="button--small"
          onClick={() => onChange("/contest", { date: contest || null, name: contestName.trim() || null, place: contestPlace.trim() || null })}
        >
          保存
        </button>
      </div>
    </section>
  );
}

function Metrics({ state }: { state: AnalysisState }) {
  const m = state.metrics;
  const month = Number(state.today.slice(5, 7));
  return (
    <section className="training-panel" aria-label="指標">
      <h3>指標</h3>
      <div className="ui-stat-grid">
        <div className="ui-stat">
          <span className="ui-stat__label">{month}月の負荷量</span>
          <span className="ui-stat__value">{tons(m.monthLoad)}</span>
          <span className="note">{saburoLabel(m.monthLoad, m.saburoKg)}</span>
        </div>
        <div className="ui-stat">
          <span className="ui-stat__label">これまでの負荷量</span>
          <span className="ui-stat__value">{tons(m.totalLoad)}</span>
          <span className="note">{saburoLabel(m.totalLoad, m.saburoKg)}</span>
        </div>
        <div className="ui-stat">
          <span className="ui-stat__label">{month}月の自己ベスト更新</span>
          <span className="ui-stat__value">{m.monthPrs}回</span>
          <span className="note">推定1RM。種目と日の数</span>
        </div>
        <div className="ui-stat">
          <span className="ui-stat__label">週の目標に届いた部位</span>
          <span className="ui-stat__value">
            {m.targetsMet}/{m.targets}
          </span>
          <span className="note">7日間のセット数が目安の下限以上</span>
        </div>
      </div>
      <p className="note">
        さぶろーは {m.saburoKg}kg で数えています(設定で変えられます)。
      </p>
    </section>
  );
}

/** 散布図の説明(2026-12-17 PR #93。ユーザー決定「なるべく詳しく。説明を見るで展開」) */
function ScatterHelp() {
  return (
    <details className="training-trend__table training-help">
      <summary>説明を見る</summary>
      <h4>何が分かるか</h4>
      <p>
        「どんなやり方をした4週間のあとに、強くなったか」を、自分の記録で確かめる図です。たとえば、セット数を多くした4週間のあとほど伸びているなら、点は右上がりに並びます。
      </p>
      <h4>1つの点</h4>
      <p>
        1つの種目の、4週間です。4週間は先週の土曜日で終わる区切りから前へ数え、今週は入れません(まだ4週間そろっていないため)。種目は、推定1RM が出る種目のうちセット数の多い8種目です。上の「種目」で1つに絞れます。
      </p>
      <h4>横の軸(その4週間のやり方)</h4>
      <ul>
        <li>週のきついセット数: その4週間の「きついセット」の数 ÷ 4。</li>
        <li>平均の回数: その4週間の全セットの、1セットあたりの回数の平均。</li>
        <li>週に何日: その種目をやった日の数 ÷ 4。</li>
      </ul>
      <h4>縦の軸(次の4週間の伸び)</h4>
      <p>
        その4週間の推定1RM のいちばん大きい値に比べて、次の4週間のいちばん大きい値が何%大きいか。推定1RM は「重さ × (1 + 回数 ÷ 40)」で、13回以上のセットは使いません(回数が多いと外れやすいため)。自重の種目は体重を足した重さで出します。
      </p>
      <h4>きついセットと RIR</h4>
      <p>
        RIR(Reps In Reserve)は、そのセットを終えたとき「限界まであと何回できたか」です。0 は限界まで、2 はあと2回できた、3+ は3回以上の余裕。種目の画面で、回数を入れたセットの下の「あと何回?」で入れます。
      </p>
      <p>
        きついセットは、RIR が 0〜2 のセットと、RIR を入れていないセットです。限界の近くまでやったセットが筋肉を育てる、という考え方によります。入れていないセットは、限界までやった前提で数えます(RIR を入れる前の記録も数えるため)。3+ のセットは数えません。
      </p>
      <h4>色</h4>
      <p>
        その4週間の時期です(減量期・増量期・調整期・維持)。分析の画面の「期分け」で決めた時期は濃い色です。期分けの無い時期は、サカミルの体重の4週間の変わり方から推定して、薄い色にします(週に 0.25% 以上減っていれば減量、0.1% 以上増えていれば増量、その間は維持)。減量中は伸びにくいので、色ごとに見るのが大事です。
      </p>
      <h4>点線(傾向)</h4>
      <p>
        すべての点にいちばん近い直線です(最小二乗法)。点が6つ以上のときだけ出ます。図の下の文は、横の値が1増えると、伸びが平均で何%変わるかです。
      </p>
      <h4>読むときの注意</h4>
      <ul>
        <li>点の並びは「一緒に動いている」ことを示すだけで、原因とは限りません。たとえば増量期はセット数も伸びも大きくなりやすく、時期の違いだけで右上がりに見えることがあります。</li>
        <li>点が少ないうちは、1つの点で傾向が大きく変わります。数か月分たまってから見るのがおすすめです。</li>
        <li>推定1RM は、その日にいちばん重い・回数の多いセットをやったかで変わります。限界まで試さなかった4週間は、伸びが小さく出ます。</li>
      </ul>
      <p>点を押すと、その点の種目・4週間・値が出ます。「数字で見る」では、すべての点を表で見られます。</p>
    </details>
  );
}

function Drops({ state, catalog }: { state: AnalysisState; catalog: Catalog }) {
  if (!state.cut) return null;
  return (
    <section className={state.drops.length > 0 ? "training-panel ui-panel--warn" : "training-panel"} aria-label="減量中の筋力">
      <h3>減量中の筋力</h3>
      <p className="note">
        {state.cut.inferred ? "体重が減っているので、4週前から減量中とみなしています。" : `${dateLabel(state.cut.start, true)}からの減量期。`}
        減量前の4週と直近2週の推定1RM を比べ、5%以上落ちた種目を出します。
      </p>
      {state.drops.length === 0 ? (
        <p className="message">5%以上落ちた種目はありません。</p>
      ) : (
        <ul className="training-drops">
          {state.drops.map((d) => (
            <li key={d.exerciseId}>
              <span>{catalog.find(d.exerciseId)?.name ?? d.exerciseId}</span>
              <span>
                {d.before.toFixed(1)} → {d.now.toFixed(1)}kg <b>{d.pct.toFixed(1)}%</b>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const AXES = {
  weeklySets: { label: "週のきついセット数", unit: "セット", get: (p: ScatterPoint) => p.weeklySets },
  avgReps: { label: "平均の回数", unit: "回", get: (p: ScatterPoint) => p.avgReps },
  daysPerWeek: { label: "週に何日", unit: "日", get: (p: ScatterPoint) => p.daysPerWeek },
} as const;
type AxisKey = keyof typeof AXES;

const TONES: readonly (PhaseTone | "none")[] = ["cut", "bulk", "peak", "maintain", "none"];
const toneLabel = (t: PhaseTone | "none") => (t === "none" ? "分からない" : PHASE_LABELS[t]);

const W = 340;
const H = 220;
const PAD = { left: 40, right: 10, top: 10, bottom: 28 };

function niceRange(lo: number, hi: number): [number, number, number] {
  const span = Math.max(hi - lo, 1e-6);
  const raw = span / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((n) => n * mag).find((s) => s >= raw)!;
  return [Math.floor(lo / step) * step, Math.ceil(hi / step) * step, step];
}

function Scatter({ state, catalog }: { state: AnalysisState; catalog: Catalog }) {
  const [axis, setAxis] = useState<AxisKey>("weeklySets");
  const [exercise, setExercise] = useState<string>("all");
  const [selected, setSelected] = useState<number | null>(null);
  const ids = [...new Set(state.points.map((p) => p.exerciseId))];
  const pts = state.points.filter((p) => exercise === "all" || p.exerciseId === exercise);
  const ax = AXES[axis];
  const xy = pts.map((p) => ({ x: ax.get(p), y: p.growth }));
  const slope = trendSlope(xy);
  const name = (id: string) => catalog.find(id)?.name ?? id;

  if (state.points.length === 0) {
    return (
      <section className="training-panel" aria-label="どんなトレーニングで伸びるか">
        <h3>どんなトレーニングで伸びるか</h3>
        <p className="note">4週ごとに比べるので、2か月分ほどの記録がたまると出ます。</p>
      </section>
    );
  }
  const [x0, x1, xs] = niceRange(Math.min(...xy.map((p) => p.x), 0), Math.max(...xy.map((p) => p.x), 1));
  const [y0, y1, ys] = niceRange(Math.min(...xy.map((p) => p.y), -5), Math.max(...xy.map((p) => p.y), 5));
  const sx = (v: number) => PAD.left + ((v - x0) / (x1 - x0)) * (W - PAD.left - PAD.right);
  const sy = (v: number) => PAD.top + (1 - (v - y0) / (y1 - y0)) * (H - PAD.top - PAD.bottom);
  const ticks = (a: number, b: number, s: number) => Array.from({ length: Math.round((b - a) / s) + 1 }, (_, i) => Math.round((a + i * s) * 1000) / 1000);
  const mx = xy.reduce((a, p) => a + p.x, 0) / Math.max(1, xy.length);
  const my = xy.reduce((a, p) => a + p.y, 0) / Math.max(1, xy.length);
  const sel = selected !== null ? pts[selected] : undefined;
  const fmt = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));
  const signed = (v: number) => `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`;

  return (
    <section className="training-panel" aria-label="どんなトレーニングで伸びるか">
      <h3>どんなトレーニングで伸びるか</h3>
      <p className="note">1つの点は、1つの種目の4週間。横はその4週のやり方、縦は次の4週で推定1RM がどれだけ伸びたか。</p>
      <div className="training-scatter__controls">
        <select value={axis} aria-label="横の軸" onChange={(e) => (setAxis(e.target.value as AxisKey), setSelected(null))}>
          {(Object.keys(AXES) as AxisKey[]).map((k) => (
            <option key={k} value={k}>
              {AXES[k].label}
            </option>
          ))}
        </select>
        <select value={exercise} aria-label="種目" onChange={(e) => (setExercise(e.target.value), setSelected(null))}>
          <option value="all">よくやる種目すべて</option>
          {ids.map((id) => (
            <option key={id} value={id}>
              {name(id)}
            </option>
          ))}
        </select>
      </div>
      <p className="training-scatter__value">
        {sel ? `${name(sel.exerciseId)} ${dateLabel(sel.start)}〜: ${fmt(ax.get(sel))}${ax.unit} → 次の4週 ${signed(sel.growth)}` : "点を押すと中身が出ます"}
      </p>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="training-scatter__svg"
        role="img"
        aria-label={`${ax.label}と、次の4週の伸び`}
        onClick={(e) => {
          // 押した所にいちばん近い点を選ぶ(点が重なっても選べるように。遠すぎれば選ばない)
          const box = e.currentTarget.getBoundingClientRect();
          const px = ((e.clientX - box.left) / box.width) * W;
          const py = ((e.clientY - box.top) / box.height) * H;
          let best: number | null = null;
          let bestD = 18 * 18;
          pts.forEach((p, i) => {
            const d = (sx(ax.get(p)) - px) ** 2 + (sy(p.growth) - py) ** 2;
            if (d < bestD) {
              bestD = d;
              best = i;
            }
          });
          setSelected(best === selected ? null : best);
        }}
      >
        {ticks(y0, y1, ys).map((t) => (
          <g key={`y${t}`}>
            <line className={t === 0 ? "training-scatter__zero" : "ui-chart__grid"} x1={PAD.left} x2={W - PAD.right} y1={sy(t)} y2={sy(t)} />
            <text className="ui-chart__tick" x={PAD.left - 4} y={sy(t)} textAnchor="end" dominantBaseline="middle">
              {t > 0 ? `+${t}` : t}%
            </text>
          </g>
        ))}
        {ticks(x0, x1, xs).map((t) => (
          <text key={`x${t}`} className="ui-chart__tick" x={sx(t)} y={H - PAD.bottom + 14} textAnchor="middle">
            {t}
          </text>
        ))}
        <text className="ui-chart__tick" x={W - PAD.right} y={H - 2} textAnchor="end">
          {ax.label}({ax.unit})
        </text>
        {slope !== null && (
          <line
            className="training-scatter__trend"
            x1={sx(x0)}
            x2={sx(x1)}
            y1={sy(my + slope * (x0 - mx))}
            y2={sy(my + slope * (x1 - mx))}
          />
        )}
        {pts.map((p, i) => (
          <circle
            key={`${p.exerciseId}${p.start}`}
            className={`training-scatter__dot training-tone--${p.tone ?? "none"}${p.inferred ? " training-scatter__dot--inferred" : ""}${selected === i ? " training-scatter__dot--on" : ""}`}
            cx={sx(ax.get(p))}
            cy={sy(p.growth)}
            r={selected === i ? 7 : 5}
          />
        ))}
      </svg>
      <ul className="training-scatter__legend">
        {TONES.filter((t) => pts.some((p) => (p.tone ?? "none") === t)).map((t) => (
          <li key={t}>
            <span className={`training-tone training-tone--${t}`} aria-hidden="true" />
            {toneLabel(t)}
          </li>
        ))}
        {pts.some((p) => p.inferred) && <li className="note">薄い点は体重からの推定</li>}
      </ul>
      <p className="note">
        {slope === null
          ? `点が少ないので、まだ傾向は出せません(${pts.length}点。6点から)。`
          : `傾向(${pts.length}点): ${ax.label}が1${ax.unit}多いと、伸びが ${signed(slope)}。点が少ないうちは目安です。`}
        きついセットは、RIR が 2 以下か、RIR を入れていないセット。
      </p>
      <ScatterHelp />
      <details className="training-trend__table">
        <summary>数字で見る</summary>
        <table>
          <thead>
            <tr>
              <th scope="col">種目</th>
              <th scope="col">4週</th>
              <th scope="col">{ax.label}</th>
              <th scope="col">伸び</th>
              <th scope="col">期</th>
            </tr>
          </thead>
          <tbody>
            {pts.map((p) => (
              <tr key={`${p.exerciseId}${p.start}`}>
                <th scope="row">{name(p.exerciseId)}</th>
                <td>{dateLabel(p.start)}〜</td>
                <td>{fmt(ax.get(p))}</td>
                <td>{signed(p.growth)}</td>
                <td>{toneLabel(p.tone ?? "none")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}

export function AnalysisView({ apiFetch, featureId }: { apiFetch: ApiFetch; featureId: string }) {
  const catalog = useCatalog(apiFetch).catalog ?? DEFAULT_CATALOG;
  const [state, setState] = useState<AnalysisState | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    apiFetch("/analysis")
      .then((r) => r.json() as Promise<AnalysisState>)
      .then((s) => alive && setState(s))
      .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [apiFetch]);

  if (!state) return error ? <p className="message message--error">{error}</p> : <p className="message">読み込み中…</p>;
  const change = (path: string, body: unknown) => {
    setError(null);
    apiFetch(path, { method: "PUT", body: JSON.stringify(body) })
      .then((r) => r.json() as Promise<AnalysisState>)
      .then(setState)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };
  return (
    <div className="training-screen">
      {error && <p className="message message--error">{error}</p>}
      <PhasePanel state={state} onChange={change} />
      <Drops state={state} catalog={catalog} />
      <Metrics state={state} />
      <Scatter state={state} catalog={catalog} />
      {isSelfSelected() && (
        <Link href={`/${featureId}/photos/`} className="training-home__history">
          定点写真 ›
        </Link>
      )}
    </div>
  );
}
