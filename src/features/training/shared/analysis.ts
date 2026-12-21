/**
 * 分析と指標・フィジーク向けの計算(段階6・7。2026-12-17 PR #91。画面とサーバーの両方で使う)。
 * - さぶろー何頭分(メモ「さぶろー以外の指標」。富士山換算は 2026-12-17 にやめた: 分かりにくいため。ユーザー決定)
 * - 期分け(増量期・減量期・調整期)と、期分けが無い期間の体重からの推定
 * - 4週ごとの散布図(その4週の週セット数・回数・頻度と、次の4週の推定1RM の伸び率)
 * - 減量中の筋力低下(推定1RM が5%以上落ちた種目)
 * 数字の決め方は Claude の判断(メモに書く)。
 */
import { addDays } from "../../../core/shared/time";
import { setOneRm } from "./calc";
import type { Exercise } from "./exercises";
import type { PhaseInfo } from "./types";

// ---- 日付 ----

const DAY_MS = 86_400_000;
const dayNum = (date: string) => Math.round(Date.parse(`${date}T00:00:00Z`) / DAY_MS);
const fromNum = (n: number) => new Date(n * DAY_MS).toISOString().slice(0, 10);
export const shiftDate = (date: string, days: number) => fromNum(dayNum(date) + days);
/** 週の初め(日曜) */
export const sundayOf = (date: string) => shiftDate(date, -new Date(`${date}T00:00:00Z`).getUTCDay());
export const daysBetween = (from: string, to: string) => dayNum(to) - dayNum(from);

// ---- さぶろー ----

/** さぶろーの体重の初期値(kg)。設定で変える(メモの決定)。実際の値が分からないので仮の値(Claude の判断) */
export const DEFAULT_SABURO_KG = 10;

/** 負荷量(kg)が、さぶろー何頭分か */
export function saburoCount(loadKg: number, saburoKg: number): number {
  return saburoKg > 0 ? loadKg / saburoKg : 0;
}

/** 「1,234頭分」の形 */
export function saburoLabel(loadKg: number, saburoKg: number): string {
  const n = saburoCount(loadKg, saburoKg);
  return `さぶろー ${n >= 10 ? Math.round(n).toLocaleString("ja-JP") : n.toFixed(1)}頭分`;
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

// ---- 推奨セット数(PR #97。ユーザー依頼「種目ごとに、過去のトレーニングデータをもとに推奨セット数」) ----

/** 1回あたりのセット数ごとの、次の4週の推定1RM の伸び */
export interface SetsBucket {
  /** 1回あたりのセット数(4週の平均を四捨五入) */
  sets: number;
  /** その4週の数 */
  blocks: number;
  /** 次の4週の推定1RM の伸び(%)の中央値。時期による差をならした値(下の recommendSets) */
  growth: number;
}

export interface SetsRecommendation {
  /** 推奨のセット数(1回あたり)。記録が無ければ null */
  sets: number | null;
  /**
   * growth: いつもより伸びたセット数がある。close: 比べられたが、いつものセット数との差が小さい。
   * usual: 比べられるだけの記録が無い。どちらも、いつものセット数を出す
   */
  basis: "growth" | "close" | "usual" | null;
  /** いつものセット数(直近8週の1回あたりの中央値。無ければ全期間) */
  usual: number | null;
  buckets: SetsBucket[];
  /** 比べた4週の数と、減量期なので外した4週の数 */
  blocks: number;
  excludedCut: number;
}

/** 推奨に使う、セット数ごとの4週の最小の数と、全体の最小の数(Claude の判断) */
export const RECOMMEND_MIN_PER_BUCKET = 3;
export const RECOMMEND_MIN_BLOCKS = 4;
/** いつものセット数より、この差(%の点)以上伸びたときだけ、別のセット数を勧める(Claude の判断) */
export const RECOMMEND_MARGIN_PCT = 1;
/** いつものセット数を見る期間(日) */
export const USUAL_DAYS = 56;

/** 中央値(偶数個なら真ん中の2つの平均) */
const medianOf = (xs: readonly number[]): number | null => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const median = (xs: readonly number[]): number | null => {
  const v = medianOf(xs);
  return v === null ? null : Math.round(v);
};

/**
 * その種目の推奨セット数(1回あたり)。sets はその種目のセット(アップとドロップは入れない)。数字の決め方は Claude の判断。
 * 1. 散布図と同じ4週の区切りで、4週ごとに「1回あたりのセット数(平均を四捨五入)」と「次の4週の推定1RM の伸び」を組にする。
 *    減量期(本人の期分けか体重からの推定)にかかる組は、セット数と関係なく伸びが落ちるので外す。
 * 2. 伸びは続けるほど小さくなり、セット数は続けるほど増えやすい(始めた頃の少ないセット数が、よく伸びたように見える)。
 *    そこで、伸びを時期(何番目の4週か)の直線でならしてから、セット数ごとに中央値をとる
 *    (種目の入れ替えや記録の誤りで、1回だけ大きく伸びた4週に引っぱられないように、平均ではなく中央値)。
 * 3. 3組以上あるセット数のうち、いちばん伸びたものが、いつものセット数の組(無ければ、いちばん近いセット数の組)より
 *    1%の点以上伸びていれば、それを勧める。
 *    組が4つ未満か、比べられるセット数(3組以上)が2種類未満か、差が小さければ、いつものセット数にする。
 */
export function recommendSets(
  find: Find,
  sets: readonly AnalysisSet[],
  today: string,
  phases: readonly Phase[],
  weights: readonly { date: string; kg: number }[],
): SetsRecommendation {
  const done = sets.filter((s) => s.reps !== null && s.reps > 0 && s.date <= today);
  const perDay = new Map<string, number>();
  for (const s of done) perDay.set(s.date, (perDay.get(s.date) ?? 0) + 1);
  const recent = [...perDay].filter(([d]) => d > shiftDate(today, -USUAL_DAYS)).map(([, n]) => n);
  const usual = median(recent.length > 0 ? recent : [...perDay.values()]);
  const usualBasis = usual === null ? null : ("usual" as const);
  if (done.length === 0) return { sets: usual, basis: usualBasis, usual, buckets: [], blocks: 0, excludedCut: 0 };

  const endEx = sundayOf(today);
  const first = done.reduce((m, s) => (s.date < m ? s.date : m), done[0]!.date);
  const blocks: { start: string; end: string }[] = [];
  for (let end = endEx; daysBetween(first, end) > 0; end = shiftDate(end, -BLOCK_DAYS)) blocks.unshift({ start: shiftDate(end, -BLOCK_DAYS), end });
  const inBlock = (b: { start: string; end: string }) => done.filter((s) => s.date >= b.start && s.date < b.end);
  const pairs: { at: number; sets: number; growth: number }[] = [];
  let excludedCut = 0;
  for (let i = 0; i + 1 < blocks.length; i++) {
    const b = blocks[i]!;
    const n = blocks[i + 1]!;
    const cur = inBlock(b);
    const before = bestOneRm(find, cur);
    const after = bestOneRm(find, inBlock(n));
    if (before === null || after === null || before <= 0) continue;
    if (toneOf(phases, weights, b.start, b.end).tone === "cut" || toneOf(phases, weights, n.start, n.end).tone === "cut") {
      excludedCut += 1;
      continue;
    }
    const days = new Set(cur.map((s) => s.date)).size;
    pairs.push({ at: i, sets: Math.round(cur.length / days), growth: (after / before - 1) * 100 });
  }
  // 時期による差をならす: 伸びから「何番目の4週か」の傾きの分を引く(真ん中の時期の高さは残す)。
  // 傾きは、外れた4週に引っぱられにくいよう、2組ずつの傾きの中央値(Theil–Sen)にする
  const slopes: number[] = [];
  for (let i = 0; i < pairs.length; i++)
    for (let j = i + 1; j < pairs.length; j++) if (pairs[j]!.at !== pairs[i]!.at) slopes.push((pairs[j]!.growth - pairs[i]!.growth) / (pairs[j]!.at - pairs[i]!.at));
  const slope = pairs.length >= 3 ? (medianOf(slopes) ?? 0) : 0;
  const meanAt = pairs.reduce((a, p) => a + p.at, 0) / Math.max(1, pairs.length);
  const byCount = new Map<number, number[]>();
  for (const p of pairs) byCount.set(p.sets, [...(byCount.get(p.sets) ?? []), p.growth - slope * (p.at - meanAt)]);
  const buckets = [...byCount]
    .map(([n, gs]) => ({ sets: n, blocks: gs.length, growth: medianOf(gs)! }))
    .sort((a, b) => a.sets - b.sets);
  const base = { usual, buckets, blocks: pairs.length, excludedCut };
  const eligible = buckets.filter((b) => b.blocks >= RECOMMEND_MIN_PER_BUCKET);
  if (pairs.length < RECOMMEND_MIN_BLOCKS || eligible.length < 2) return { ...base, sets: usual, basis: usualBasis };
  const best = eligible.reduce((a, b) => (b.growth > a.growth ? b : a));
  // いつものセット数の組(無ければ、いちばん近いセット数の組)と比べる
  const ref = usual === null ? null : eligible.reduce((a, b) => (Math.abs(b.sets - usual) < Math.abs(a.sets - usual) || (Math.abs(b.sets - usual) === Math.abs(a.sets - usual) && b.sets > a.sets) ? b : a));
  if (ref && (best.sets === ref.sets || best.growth - ref.growth < RECOMMEND_MARGIN_PCT)) return { ...base, sets: usual, basis: "close" };
  return { ...base, sets: best.sets, basis: "growth" };
}

// ---- 今の期の文(ホーム・分析・ウィジェットで使う) ----

/** 今の期の文。例: 「減量期 3週目(17日目)」「体重からみて減量中」 */
export function phaseText(p: PhaseInfo): string | null {
  // 「増量期 19週目(127日目)」(日数は PR #93。ユーザー依頼)
  if (p.tone && !p.inferred) return `${PHASE_LABELS[p.tone]}${p.week ? ` ${p.week}週目` : ""}${p.day ? `(${p.day}日目)` : ""}`;
  if (p.tone) return p.tone === "maintain" ? "体重からみて維持" : `体重からみて${p.tone === "cut" ? "減量" : "増量"}中`;
  return null;
}

/**
 * 今の期より前の期を、向き(増量か、減量・調整か)でまとめた範囲(新しい順。2026-12-21。ウィジェットの体重の変化に使う)。
 * 例: 今が増量期なら [直前の減量期(続く調整期も含む), その前の増量期, …]。今の期と同じ向きで続いている期は、今の期の側に含めて飛ばす。
 * to は、その次の期が始まる前の日。pick は、その範囲で拾う体重(増量はいちばん重い、減量・調整はいちばん軽い)
 */
export function previousRuns(phases: readonly Phase[], today: string): { from: string; to: string; pick: "min" | "max" }[] {
  const sorted = [...phases].sort((a, b) => (a.start < b.start ? -1 : 1));
  const current = phaseOn(sorted, today);
  if (!current) return [];
  const isBulk = (k: PhaseKind) => k === "bulk";
  let i = sorted.indexOf(current) - 1;
  while (i >= 0 && isBulk(sorted[i]!.kind) === isBulk(current.kind)) i -= 1;
  const runs: { from: string; to: string; pick: "min" | "max" }[] = [];
  while (i >= 0) {
    const last = i;
    const bulk = isBulk(sorted[i]!.kind);
    while (i - 1 >= 0 && isBulk(sorted[i - 1]!.kind) === bulk) i -= 1;
    runs.push({ from: sorted[i]!.start, to: addDays(sorted[last + 1]!.start, -1), pick: bulk ? "max" : "min" });
    i -= 1;
  }
  return runs;
}

/**
 * 体重の変化(2026-12-21 ユーザー決定。3つの期)。
 * 増量期: 前回の増量期のいちばん重い体重 → 直前の減量期のいちばん軽い体重 → いちばん新しい体重。
 * 減量期・調整期: 前回の減量期のいちばん軽い体重 → 直前の増量期のいちばん重い体重 → いちばん新しい体重。
 * 古い期の体重が無ければ、直前の期と今の2つ。直前の期の体重も無ければ null
 */
export function phaseWeightPath(phases: readonly Phase[], weights: readonly { date: string; kg: number }[], today: string): number[] | null {
  const latest = [...weights].filter((w) => w.date <= today).sort((a, b) => (a.date < b.date ? -1 : 1)).pop();
  if (!latest) return null;
  const pickIn = (r: { from: string; to: string; pick: "min" | "max" } | undefined): number | null => {
    if (!r) return null;
    const kgs = weights.filter((w) => w.date >= r.from && w.date <= r.to).map((w) => w.kg);
    if (kgs.length === 0) return null;
    return r.pick === "min" ? Math.min(...kgs) : Math.max(...kgs);
  };
  const [previous, older] = previousRuns(phases, today);
  const p = pickIn(previous);
  if (p === null) return null;
  const o = pickIn(older);
  return o === null ? [p, latest.kg] : [o, p, latest.kg];
}

/** 大会名と場所の長さの上限(設定。2026-12-21) */
export const CONTEST_NAME_MAX = 40;
export const CONTEST_PLACE_MAX = 30;

/**
 * 大会の部分(2026-12-21 ユーザー依頼「大会名や場所を設定で入れられるように。日付が入っていなくても、ハイフンで、
 * 大会まであと-日(-月-日)@場所名、まで記載」)。例: 「〇〇クラシックまであと140日(5月10日)@大阪」。
 * 大会名が無ければ「大会」、日が無い(過ぎた)・場所が無ければ「-」
 */
export function contestText(p: Pick<PhaseInfo, "contest" | "daysToContest" | "contestName" | "contestPlace">): string {
  const dated = p.contest && p.daysToContest !== null ? p.contest.split("-").map(Number) : null;
  const days = dated ? String(p.daysToContest) : "-";
  const date = dated ? `${dated[1]}月${dated[2]}日` : "-月-日";
  return `${p.contestName || "大会"}まであと${days}日(${date})@${p.contestPlace || "-"}`;
}

/**
 * ウィジェット(大サイズ)の上の1行(2026-12-21 ユーザー決定)。
 * 例: 「増量期 134日目(68.0kg→60.2kg→66.8kg)・〇〇クラシックまであと140日(5月10日)@大阪」。週目は出さない。
 * 体重の変化は phaseWeightPath(3つの期。古い期の体重が無ければ2つ)。大会の部分は contestText。
 * 本人の期分けが無ければ、体重からの推定(「体重からみて増量中」)
 */
export function phaseLine(p: PhaseInfo, path: readonly number[] | null = null): string {
  const contest = contestText(p);
  const kg = (n: number) => `${n.toFixed(1)}kg`;
  const now =
    p.tone && !p.inferred
      ? `${PHASE_LABELS[p.tone]}${p.day ? ` ${p.day}日目` : ""}${path && path.length > 0 ? `(${path.map(kg).join("→")})` : ""}`
      : phaseText(p);
  return now ? `${now}・${contest}` : contest;
}
