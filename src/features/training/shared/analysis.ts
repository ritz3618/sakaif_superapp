/**
 * 分析と指標・フィジーク向けの計算(段階6・7。2026-12-17 PR #91。画面とサーバーの両方で使う)。
 * - さぶろー何頭分・富士山換算(メモ「さぶろー以外の指標」)
 * - 期分け(増量期・減量期・調整期)と、期分けが無い期間の体重からの推定
 * - 4週ごとの散布図(その4週の週セット数・回数・頻度と、次の4週の推定1RM の伸び率)
 * - 減量中の筋力低下(推定1RM が5%以上落ちた種目)
 * 数字の決め方は Claude の判断(メモに書く)。
 */
import { setOneRm } from "./calc";
import type { Exercise } from "./exercises";

// ---- 日付 ----

const DAY_MS = 86_400_000;
const dayNum = (date: string) => Math.round(Date.parse(`${date}T00:00:00Z`) / DAY_MS);
const fromNum = (n: number) => new Date(n * DAY_MS).toISOString().slice(0, 10);
export const shiftDate = (date: string, days: number) => fromNum(dayNum(date) + days);
/** 週の初め(日曜) */
export const sundayOf = (date: string) => shiftDate(date, -new Date(`${date}T00:00:00Z`).getUTCDay());
export const daysBetween = (from: string, to: string) => dayNum(to) - dayNum(from);

// ---- さぶろー・富士山 ----

/** さぶろーの体重の初期値(kg)。設定で変える(メモの決定)。実際の値が分からないので仮の値(Claude の判断) */
export const DEFAULT_SABURO_KG = 10;
export const FUJI_M = 3776;

/** 負荷量(kg)が、さぶろー何頭分か */
export function saburoCount(loadKg: number, saburoKg: number): number {
  return saburoKg > 0 ? loadKg / saburoKg : 0;
}

/** 「1,234頭分」の形 */
export function saburoLabel(loadKg: number, saburoKg: number): string {
  const n = saburoCount(loadKg, saburoKg);
  return `さぶろー ${n >= 10 ? Math.round(n).toLocaleString("ja-JP") : n.toFixed(1)}頭分`;
}

/**
 * 1回で動く距離(m)の目安。種目の下の部位ごとの初期値と、種目ごとの例外(Claude の判断。身長170cm前後の一般的な可動域)。
 * 富士山換算だけに使う(負荷量・メッツには使わない)。
 */
const PART_DISTANCE: Record<string, number> = {
  chest: 0.4, chest_upper: 0.4, chest_middle: 0.4, chest_lower: 0.4,
  shoulders: 0.5, shoulder_front: 0.5, shoulder_side: 0.5, shoulder_rear: 0.4,
  back: 0.4, back_lats: 0.5, back_traps: 0.1, back_lower: 0.4,
  arms: 0.4, biceps: 0.4, triceps: 0.4, forearm: 0.1,
  abs: 0.3, abs_rectus: 0.3, abs_obliques: 0.2,
  legs: 0.5, legs_quads: 0.5, legs_hamstrings: 0.4, legs_glutes: 0.4, legs_calves: 0.1,
};
const EXERCISE_DISTANCE: Record<string, number> = {
  barbell_squat: 0.6, smith_squat: 0.6, hack_squat: 0.5, deadlift: 0.5, romanian_deadlift: 0.5,
  pull_up: 0.6, dips: 0.5, push_up: 0.3, hip_thrust: 0.3, shrug: 0.1, calf_raise: 0.1, wrist_curl: 0.1,
  dumbbell_fly: 0.4, cable_fly: 0.4, pec_fly_machine: 0.4, crunch: 0.2, ab_roller: 0.4, hanging_leg_raise: 0.4,
};

export function liftDistanceM(exercise: Pick<Exercise, "id" | "part" | "method">): number {
  if (exercise.method === "time") return 0;
  const fixed = EXERCISE_DISTANCE[exercise.id];
  if (fixed !== undefined) return fixed;
  const sub = exercise.part.startsWith("c:") ? exercise.part.split(":")[1]! : exercise.part;
  return PART_DISTANCE[sub] ?? 0.4;
}

/**
 * 体を何m持ち上げたか: 負荷量(kg)× 動く距離(m)の合計を、体重で割る。
 * 体重が分からなければ null。
 */
export function bodyMeters(rows: readonly { load: number; distanceM: number }[], bodyKg: number | null): number | null {
  if (!bodyKg || bodyKg <= 0) return null;
  return rows.reduce((sum, r) => sum + r.load * r.distanceM, 0) / bodyKg;
}

/**
 * 富士山で表す。合目は、高さを10等分した目安(本当の合目は高さで等分されていない。Claude の判断)。
 * 例: 「富士山 2回と7合目」「富士山の4合目」「富士山の1合目まであと58m」
 */
export function fujiLabel(meters: number): string {
  const climbs = Math.floor(meters / FUJI_M);
  const gome = Math.floor(((meters % FUJI_M) / FUJI_M) * 10);
  if (climbs === 0) return gome === 0 ? `富士山の1合目まであと${Math.ceil(FUJI_M / 10 - meters)}m` : `富士山の${gome}合目`;
  return gome === 0 ? `富士山 ${climbs}回` : `富士山 ${climbs}回と${gome}合目`;
}

// ---- 期分け ----

export type PhaseKind = "bulk" | "cut" | "peak";
/** 体重から推定したときは、増量・減量・維持 */
export type PhaseTone = PhaseKind | "maintain";
export const PHASE_LABELS: Readonly<Record<PhaseTone, string>> = { bulk: "増量期", cut: "減量期", peak: "調整期", maintain: "維持" };
export const PHASE_KINDS: readonly PhaseKind[] = ["bulk", "cut", "peak"];
export const isPhaseKind = (v: unknown): v is PhaseKind => typeof v === "string" && (PHASE_KINDS as readonly string[]).includes(v);

export interface Phase {
  /** 始まる日(次の期の前の日まで続く) */
  start: string;
  kind: PhaseKind;
}

/** その日の期(本人が決めた期分け)。始まる前なら null */
export function phaseOn(phases: readonly Phase[], date: string): Phase | null {
  let found: Phase | null = null;
  for (const p of [...phases].sort((a, b) => (a.start < b.start ? -1 : 1))) if (p.start <= date) found = p;
  return found;
}

/** 体重が週に何%変わったか(最小二乗の傾き ÷ 平均)。4件以上・14日以上の幅が無ければ null */
export function weightTrendPct(weights: readonly { date: string; kg: number }[]): number | null {
  if (weights.length < 4) return null;
  const xs = weights.map((w) => dayNum(w.date));
  if (Math.max(...xs) - Math.min(...xs) < 14) return null;
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = weights.reduce((a, w) => a + w.kg, 0) / weights.length;
  let num = 0;
  let den = 0;
  weights.forEach((w, i) => {
    num += (xs[i]! - mx) * (w.kg - my);
    den += (xs[i]! - mx) ** 2;
  });
  return den === 0 || my <= 0 ? null : ((num / den) * 7 * 100) / my;
}

/**
 * 体重の変わり方から、増量・減量・維持を推定する(サカミルの体重を使う)。
 * 週に -0.25% 以下なら減量、+0.1% 以上なら増量、その間は維持(Claude の判断)。
 * メモではサカミルのカロリー収支で分ける案だったが、収支は共通データに無く、体重の変化は収支の結果なので、こちらにした。
 */
export function inferTone(weights: readonly { date: string; kg: number }[]): PhaseTone | null {
  const pct = weightTrendPct(weights);
  if (pct === null) return null;
  return pct <= -0.25 ? "cut" : pct >= 0.1 ? "bulk" : "maintain";
}

/** 期間の色分け: 本人の期分けがあればそれ(期間の真ん中の日)、無ければ体重から推定 */
export function toneOf(phases: readonly Phase[], weights: readonly { date: string; kg: number }[], from: string, toExclusive: string): { tone: PhaseTone | null; inferred: boolean } {
  const mid = shiftDate(from, Math.floor(daysBetween(from, toExclusive) / 2));
  const own = phaseOn(phases, mid);
  if (own) return { tone: own.kind, inferred: false };
  return { tone: inferTone(weights.filter((w) => w.date >= from && w.date < toExclusive)), inferred: true };
}

// ---- 4週ごとの散布図 ----

export interface AnalysisSet {
  date: string;
  exerciseId: string;
  weight: number | null;
  reps: number | null;
  bodyKg: number | null;
  /** 限界まであと何回(0・1・2、3 は「3回以上」)。空は記録なし */
  rir: number | null;
}

/** きついセット: RIR が 2 以下か、記録なし(RIR を入れる前の記録も数える)。「3以上」は数えない(Claude の判断) */
export const isHardSet = (s: { rir: number | null }) => s.rir === null || s.rir <= 2;

export const BLOCK_DAYS = 28;
/** 散布図に出す種目の数(セット数の多い順) */
export const MAIN_EXERCISES = 8;

export interface ScatterPoint {
  exerciseId: string;
  /** その4週の始まり */
  start: string;
  /** その4週の、きついセットの週あたりの数 */
  weeklySets: number;
  /** 平均の回数 */
  avgReps: number;
  /** 週に何日やったか */
  daysPerWeek: number;
  /** 次の4週の推定1RM のいちばん大きい値の、その4週に比べた伸び(%) */
  growth: number;
  tone: PhaseTone | null;
  inferred: boolean;
}

type Find = (id: string) => Pick<Exercise, "id" | "method" | "bodyFactor"> | undefined;

/** よくやる種目(推定1RM の出る種目のうち、セット数の多い順) */
export function mainExercises(find: Find, sets: readonly AnalysisSet[], limit = MAIN_EXERCISES): string[] {
  const count = new Map<string, number>();
  for (const s of sets) {
    const e = find(s.exerciseId);
    if (!e || e.method === "time" || s.reps === null) continue;
    count.set(s.exerciseId, (count.get(s.exerciseId) ?? 0) + 1);
  }
  return [...count].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([id]) => id);
}

function bestOneRm(find: Find, sets: readonly AnalysisSet[]): number | null {
  let best: number | null = null;
  for (const s of sets) {
    const e = find(s.exerciseId);
    const rm = e ? setOneRm(e, s) : null;
    if (rm !== null && (best === null || rm > best)) best = rm;
  }
  return best;
}

/**
 * 4週ごとに区切り(今週は入れない。先週の土曜で終わる4週から前へ)、
 * よくやる種目ごとに、その4週のやり方と、次の4週の推定1RM の伸びを1点にする。
 */
export function scatterPoints(
  find: Find,
  sets: readonly AnalysisSet[],
  today: string,
  phases: readonly Phase[],
  weights: readonly { date: string; kg: number }[],
): ScatterPoint[] {
  const done = sets.filter((s) => s.reps !== null && s.reps > 0);
  if (done.length === 0) return [];
  const endEx = sundayOf(today);
  const first = done.reduce((m, s) => (s.date < m ? s.date : m), done[0]!.date);
  const blocks: { start: string; end: string }[] = [];
  for (let end = endEx; daysBetween(first, end) > 0; end = shiftDate(end, -BLOCK_DAYS)) blocks.unshift({ start: shiftDate(end, -BLOCK_DAYS), end });
  const points: ScatterPoint[] = [];
  for (const id of mainExercises(find, done)) {
    const own = done.filter((s) => s.exerciseId === id);
    const inBlock = (b: { start: string; end: string }) => own.filter((s) => s.date >= b.start && s.date < b.end);
    for (let i = 0; i + 1 < blocks.length; i++) {
      const b = blocks[i]!;
      const cur = inBlock(b);
      const next = inBlock(blocks[i + 1]!);
      const before = bestOneRm(find, cur);
      const after = bestOneRm(find, next);
      if (before === null || after === null || before <= 0) continue;
      const hard = cur.filter(isHardSet);
      const tone = toneOf(phases, weights, b.start, b.end);
      points.push({
        exerciseId: id,
        start: b.start,
        weeklySets: hard.length / 4,
        avgReps: cur.reduce((a, s) => a + (s.reps ?? 0), 0) / cur.length,
        daysPerWeek: new Set(cur.map((s) => s.date)).size / 4,
        growth: (after / before - 1) * 100,
        tone: tone.tone,
        inferred: tone.inferred,
      });
    }
  }
  return points;
}

/** 傾向(最小二乗の傾き)。点が少ない(6点未満)か、横の値が全部同じなら null */
export function trendSlope(points: readonly { x: number; y: number }[]): number | null {
  if (points.length < 6) return null;
  const mx = points.reduce((a, p) => a + p.x, 0) / points.length;
  const my = points.reduce((a, p) => a + p.y, 0) / points.length;
  let num = 0;
  let den = 0;
  for (const p of points) {
    num += (p.x - mx) * (p.y - my);
    den += (p.x - mx) ** 2;
  }
  return den === 0 ? null : num / den;
}

// ---- 減量中の筋力低下 ----

/** 推定1RM がこれ以上落ちたら知らせる(%。メモの決定) */
export const DROP_ALERT_PCT = 5;

export interface StrengthDrop {
  exerciseId: string;
  /** 減量を始める前の4週のいちばん大きい推定1RM */
  before: number;
  /** 直近2週のいちばん大きい推定1RM */
  now: number;
  /** 変わった割合(%。マイナスが低下) */
  pct: number;
}

/**
 * 減量を始めた日(cutStart)の前の4週と、直近2週(今日を含む14日)の推定1RM を比べ、
 * よくやる種目のうち5%以上落ちたものを返す(落ちた順)。
 */
export function strengthDrops(find: Find, sets: readonly AnalysisSet[], cutStart: string, today: string): StrengthDrop[] {
  const out: StrengthDrop[] = [];
  const recentFrom = shiftDate(today, -13);
  for (const id of mainExercises(find, sets)) {
    const own = sets.filter((s) => s.exerciseId === id);
    const before = bestOneRm(find, own.filter((s) => s.date >= shiftDate(cutStart, -BLOCK_DAYS) && s.date < cutStart));
    const now = bestOneRm(find, own.filter((s) => s.date >= recentFrom && s.date <= today && s.date >= cutStart));
    if (before === null || now === null) continue;
    const pct = (now / before - 1) * 100;
    if (pct <= -DROP_ALERT_PCT) out.push({ exerciseId: id, before, now, pct });
  }
  return out.sort((a, b) => a.pct - b.pct);
}

/**
 * 今が減量中なら、その始まりの日。本人の期分けが減量期ならその開始日。
 * 期分けが無ければ、直近4週の体重が減量の傾きのとき、4週前を始まりとみなす(Claude の判断)。
 */
export function cutStartOn(phases: readonly Phase[], weights: readonly { date: string; kg: number }[], today: string): { start: string; inferred: boolean } | null {
  const own = phaseOn(phases, today);
  if (own) return own.kind === "cut" ? { start: own.start, inferred: false } : null;
  const from = shiftDate(today, -(BLOCK_DAYS - 1));
  return inferTone(weights.filter((w) => w.date >= from && w.date <= today)) === "cut" ? { start: from, inferred: true } : null;
}

// ---- 大会までのカウントダウン ----

/** 大会の日までの日数(当日は 0)。過ぎていれば null */
export function daysUntil(today: string, contest: string | null): number | null {
  if (!contest) return null;
  const n = daysBetween(today, contest);
  return n >= 0 ? n : null;
}
