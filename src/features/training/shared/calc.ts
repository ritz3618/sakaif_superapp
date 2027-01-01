/**
 * 筋トレ記録の計算(画面にもサーバーにも依らない純粋な計算。テストで確かめる)。
 * 決まりは筋トレ記録のメモの「決まったこと」(2026-12-15 ユーザー採用)。
 */
import { parsePartKey, type MajorPartId, type RecordMethod } from "./exercises";

// ---- 負荷量 ----

export interface SetInput {
  method: RecordMethod;
  /** 入れた重さ(kg)。ダンベルは両手の合計、片側の種目は片側、自重は加重(無ければ 0)。時間の種目は使わない */
  weight: number | null;
  /** 回数(時間の種目は秒数) */
  reps: number;
  /** その日の体重(kg。自重の種目だけ使う) */
  bodyKg?: number | null;
  /** 体重の係数(自重の種目だけ使う) */
  bodyFactor?: number;
}

/**
 * 1セットの負荷量(kg)。
 * 自重の種目で体重が分からなければ null(加重だけで数えると、今のアプリの加重懸垂と同じく小さく出てしまうため)。
 * 時間の種目は 0(負荷量に入れない)。
 */
export function setLoad(set: SetInput): number | null {
  const w = set.weight ?? 0;
  switch (set.method) {
    // 片側の種目も2倍しない(今のアプリと同じ。ユーザー決定 2026-12-16)
    case "weight":
    case "dumbbell":
    case "unilateral":
      return w * set.reps;
    case "bodyweight":
    case "bodyweight_unilateral": {
      if (set.bodyKg === null || set.bodyKg === undefined) return null;
      return (set.bodyKg * (set.bodyFactor ?? 1) + w) * set.reps;
    }
    case "time":
      return 0;
  }
}

/**
 * 推定1RM などに使う「1回あたりに持ち上げた重さ」(kg)。
 * 入れた重さのまま(ダンベルは両手の合計、片側の種目は片側。今のアプリの RM と同じ)、自重は体重 × 係数 + 加重。時間の種目と、体重の分からない自重は null。
 */
export function liftedWeight(set: SetInput): number | null {
  const w = set.weight ?? 0;
  switch (set.method) {
    case "weight":
    case "dumbbell":
    case "unilateral":
      return w;
    case "bodyweight":
    case "bodyweight_unilateral":
      return set.bodyKg === null || set.bodyKg === undefined ? null : set.bodyKg * (set.bodyFactor ?? 1) + w;
    case "time":
      return null;
  }
}

// ---- 推定1RM ----

/** 推定1RM を出す回数の上限。これより多い回数のセットは、表示はするが伸びの判定に使わない(筋トレ記録のメモの決定) */
export const RM_MAX_REPS = 12;

/**
 * 推定1RM(kg)= 重さ × (1 + 回数 ÷ 40)。
 * 今のアプリ(筋トレMEMO)と同じ式(O'Conner の式)。スクリーンショットの7つの値(145kg×9回 → 177.63kg など)がすべて合う。
 * 同じ式にすると、取り込んだ過去の記録の自己ベストと、これからの記録を比べられる(Claude の判断 2026-12-15)。
 * 1回だけのセットは、重さそのもの(今のアプリと同じ。過去の記録の PDF で確認。Claude の判断 2026-12-16)。
 */
export function estimate1RM(weight: number, reps: number): number {
  if (weight <= 0 || reps <= 0) return 0;
  if (reps === 1) return weight;
  return weight * (1 + reps / 40);
}

/**
 * そのセットの推定1RM(12回以下のセットだけ。自己ベストと同じ決まり)。時間の種目・体重の分からない自重・回数の無いセットは null。
 * 共有の画像と、ホームのその日の種目の「RM」に使う(2026-12-16)。
 */
export function setOneRm(exercise: { method: RecordMethod; bodyFactor?: number }, set: { weight: number | null; reps: number | null; bodyKg: number | null }): number | null {
  if (set.reps === null || set.reps <= 0 || set.reps > RM_MAX_REPS) return null;
  const lifted = liftedWeight({ method: exercise.method, weight: set.weight, reps: set.reps, bodyKg: set.bodyKg, bodyFactor: exercise.bodyFactor });
  if (lifted === null || lifted <= 0) return null;
  return estimate1RM(lifted, set.reps);
}

/** 推定1RM から、n 回できる重さ(RM の早見表)。estimate1RM の逆(1回は 1RM そのもの) */
export function weightForReps(oneRm: number, reps: number): number {
  return reps <= 1 ? oneRm : oneRm / (1 + reps / 40);
}

/** 推定1RM の推移(段階4): 日ごとの、そのセットの推定1RM のいちばん大きい値(12回以下のセットから。古い順) */
export function oneRmTrend(
  exercise: { method: RecordMethod; bodyFactor?: number },
  sets: readonly { date: string; weight: number | null; reps: number | null; bodyKg: number | null }[],
): { date: string; oneRm: number }[] {
  const best = new Map<string, number>();
  for (const s of sets) {
    const rm = setOneRm(exercise, s);
    if (rm !== null && rm > (best.get(s.date) ?? 0)) best.set(s.date, rm);
  }
  return [...best].sort(([a], [b]) => (a < b ? -1 : 1)).map(([date, oneRm]) => ({ date, oneRm }));
}

// ---- 今日の勝ち条件(段階3。メモの決定「前回 70.5kg×12 → 13回で更新」) ----

type WinSet = { weight: number | null; reps: number | null; bodyKg: number | null };
type WinExercise = { method: RecordMethod; bodyFactor?: number };

/**
 * 勝ち条件で出す重さの刻み(これの倍数に切り上げる。Claude の判断 2026-12-17)。
 * 0.5kg 刻みだと、マシンで選べない重さ(60.5kg など)を出してしまうため、よくある器具の刻みにした:
 * バーベル・マシンは 2.5kg、ダンベル(両手の合計)は 2kg(片手 1kg)、片側の種目は 1kg。
 */
export function weightStep(method: RecordMethod): number {
  return method === "weight" ? 2.5 : method === "dumbbell" ? 2 : 1;
}

export interface WinTarget {
  /** 前回のいちばんのセット(推定1RM が最大。出せないときは重さ、回数の順で最大) */
  top: { weight: number | null; reps: number; oneRm: number | null };
  /** 前回の重さで、前回を超える回数(前回 + 1) */
  beatLastReps: number;
  /** この日より前の自己ベスト(推定1RM)。無ければ null */
  best: number | null;
  /** 前回の重さで、自己ベストを超えるのに要る回数。12回を超えるときは null(重さを上げる) */
  beatBestReps: number | null;
  /** 前回の回数で、自己ベストを超えるのに要る重さ(入れる重さ。weightStep の刻み)。自重・時間の種目は null */
  beatBestWeight: number | null;
}

/**
 * 前回の記録と、この日より前の自己ベストから、今日の勝ち条件を出す(Claude の判断 2026-12-17):
 * - 前回超え: 前回のいちばんのセットと同じ重さで、1回多く
 * - 自己ベスト更新: 前回の重さで何回やれば推定1RM が自己ベストを超えるか。12回を超えるなら、前回の回数で要る重さ
 */
/**
 * いちばんのセット(推定1RM が最大。出せないときは重さ、回数の順で最大)。回数を入れたセットが無ければ null。
 * 前回の記録にも、今日の記録にも使う(勝ち条件・祝福のポップアップ)
 */
export function topSet(exercise: WinExercise, sets: readonly WinSet[]): (WinSet & { reps: number; oneRm: number | null }) | null {
  const done = sets.filter((s): s is WinSet & { reps: number } => s.reps !== null && s.reps > 0);
  if (done.length === 0) return null;
  const scored = done.map((s) => ({ s, rm: setOneRm(exercise, s) }));
  const withRm = scored.filter((x) => x.rm !== null);
  const pick = withRm.length > 0
    ? withRm.reduce((a, b) => (b.rm! > a.rm! ? b : a))
    : scored.reduce((a, b) => ((b.s.weight ?? 0) > (a.s.weight ?? 0) || ((b.s.weight ?? 0) === (a.s.weight ?? 0) && b.s.reps > a.s.reps) ? b : a));
  return { ...pick.s, oneRm: pick.rm };
}

export function winTarget(exercise: WinExercise, lastSets: readonly WinSet[], best: number | null): WinTarget | null {
  const pickSet = topSet(exercise, lastSets);
  if (!pickSet) return null;
  const pick = { s: pickSet, rm: pickSet.oneRm };
  const top = { weight: pick.s.weight, reps: pick.s.reps, oneRm: pick.rm };
  let beatBestReps: number | null = null;
  let beatBestWeight: number | null = null;
  const lifted = liftedWeight({ method: exercise.method, weight: pick.s.weight, reps: pick.s.reps, bodyKg: pick.s.bodyKg, bodyFactor: exercise.bodyFactor });
  if (best !== null && lifted !== null && lifted > 0) {
    for (let r = 1; r <= RM_MAX_REPS; r++) {
      if (estimate1RM(lifted, r) > best + 1e-9) {
        beatBestReps = r;
        break;
      }
    }
    const plain = exercise.method === "weight" || exercise.method === "dumbbell" || exercise.method === "unilateral";
    if (plain && top.reps <= RM_MAX_REPS) {
      const step = weightStep(exercise.method);
      let w = Math.ceil((weightForReps(best, top.reps) - 1e-9) / step) * step;
      if (estimate1RM(w, top.reps) <= best + 1e-9) w += step;
      beatBestWeight = Math.round(w * 100) / 100;
    }
  }
  return { top, beatLastReps: top.reps + 1, best, beatBestReps, beatBestWeight };
}

/** 今日のセットで、勝ち条件を満たしたか */
export function winProgress(exercise: WinExercise, todaySets: readonly WinSet[], target: WinTarget): { last: boolean; best: boolean } {
  const done = todaySets.filter((s): s is WinSet & { reps: number } => s.reps !== null && s.reps > 0);
  const rms = done.map((s) => setOneRm(exercise, s)).filter((v): v is number => v !== null);
  const topRm = rms.length > 0 ? Math.max(...rms) : null;
  // 同じか重い重さで回数が多い(13回のように 1RM を出さない回数でも数える)か、推定1RM が前回を超えたら
  const last =
    done.some((s) => (s.weight ?? 0) >= (target.top.weight ?? 0) && s.reps > target.top.reps) ||
    (target.top.oneRm !== null && topRm !== null && topRm > target.top.oneRm + 1e-9);
  const best = target.best !== null && topRm !== null && topRm > target.best + 1e-9;
  return { last, best };
}

// ---- 部位ごとのセット数 ----

/**
 * 種目ごとのセット数から、下の部位ごと・上の部位ごとのセット数を出す。
 * 種目は1つの部位だけに数える(ユーザー決定 2026-12-15)。上の部位には、その下の部位の分をすべて足す。
 */
export function setsByPart(sets: readonly { part: string; count: number }[]): { sub: Map<string, number>; major: Map<MajorPartId, number> } {
  const sub = new Map<string, number>();
  const major = new Map<MajorPartId, number>();
  for (const { part, count } of sets) {
    const p = parsePartKey(part);
    if (!p) continue;
    sub.set(p.id, (sub.get(p.id) ?? 0) + count);
    major.set(p.major, (major.get(p.major) ?? 0) + count);
  }
  return { sub, major };
}

// ---- トレーニング時間 ----

/** 最後の入力から、この時間空いたら終わったとみなす(ユーザー決定 2026-12-15) */
export const SESSION_GAP_MS = 30 * 60 * 1000;

export interface DoneSet {
  /** 回数を入れた時刻(ミリ秒) */
  at: number;
  /** そのときに選んでいたタイマーの秒数 */
  restSeconds: number;
  /** セットの行を作った時刻(ミリ秒。「＋ セットを追加」「前回をコピー」。2026-12-31 からトレーニング時間の起点) */
  createdAt?: number | null;
}

export interface TrainingSession {
  start: number;
  end: number;
  /** 最後のセットのあとに足した、タイマーの秒数の分を含む */
  minutes: number;
  sets: number;
}

/**
 * 回数を入れた時刻から、トレーニングの区切りと時間を出す(筋トレ記録のメモの決定)。
 * - 最初に回数を入れた時刻から、最後に回数を入れた時刻までを1回とする。
 * - 前の入力から30分以上空いたら、別の回(再開)として数える。
 * - 最後のセットそのものの時間は入らないので、各回の最後に、選んでいたタイマーの秒数を1回分足す。
 */
export function trainingSessions(sets: readonly DoneSet[]): TrainingSession[] {
  const sorted = [...sets].sort((a, b) => a.at - b.at);
  const sessions: { start: number; last: DoneSet; sets: number }[] = [];
  for (const set of sorted) {
    const current = sessions.at(-1);
    if (current && set.at - current.last.at < SESSION_GAP_MS) {
      current.last = set;
      current.sets += 1;
    } else {
      sessions.push({ start: set.at, last: set, sets: 1 });
    }
  }
  return sessions.map((s) => {
    const end = s.last.at + s.last.restSeconds * 1000;
    return { start: s.start, end, minutes: (end - s.start) / 60_000, sets: s.sets };
  });
}

/**
 * その日のトレーニング時間(分。2026-12-31 ユーザー決定で数え方を変えた):
 * - 起点は、その日のいちばん最初の記録。回数を入れたセットの、行を作った時刻(無ければ回数を入れた時刻)のいちばん早いもの。
 *   1セット目をこなしている時間も入る。回数を入れなかった予定のセットは数えない
 * - 終わりは、最後に回数を入れたセット + そのとき選んでいたタイマーの秒数。途中で30分以上あいても区切らない
 * - トレーニング中(最後の入力から30分以内)に「今」まで数えるのは、画面の表示だけ(liveTrainingMinutes)
 * 前は、回数を入れた時刻から数え、30分以上あいたら別の回として足していた(trainingSessions。日付をまたぐ判定には今も使う)
 */
export function trainingMinutes(sets: readonly DoneSet[]): number {
  const span = trainingSpan(sets);
  return span ? (span.end - span.start) / 60_000 : 0;
}

/** その日のトレーニングの起点・最後に回数を入れた時刻・終わり(ミリ秒)。セットが無ければ null */
export function trainingSpan(sets: readonly DoneSet[]): { start: number; lastAt: number; end: number } | null {
  if (sets.length === 0) return null;
  const start = Math.min(...sets.map((s) => Math.min(s.at, s.createdAt ?? s.at)));
  const last = sets.reduce((a, b) => (b.at > a.at ? b : a));
  return { start, lastAt: last.at, end: last.at + last.restSeconds * 1000 };
}

/**
 * 画面に出す今のトレーニング時間(分。2026-12-31 ユーザー決定「トレーニング中は今まで」)。
 * 最後に回数を入れてから30分以内は、起点から今までを数える(記録した分より短くはしない)。30分あいたら、記録した分で止まる
 */
export function liveTrainingMinutes(recorded: number, startAt: number | null, lastAt: number | null, now: number): number {
  if (startAt === null || lastAt === null || now - lastAt >= SESSION_GAP_MS) return recorded;
  return Math.max(recorded, (now - startAt) / 60_000);
}

/**
 * 回数を入れたセットを、どの日の記録にするか。
 * 日付をまたいだトレーニングは、最初のセットの日に数える(Claude の判断)。
 * 前に回数を入れたセットが30分以内なら、その日。そうでなければ、今日(日本時間)。
 */
export function trainingDateFor(today: string, now: number, previous: { at: number; date: string } | null): string {
  if (previous && now - previous.at < SESSION_GAP_MS && previous.date < today) return previous.date;
  return today;
}

// ---- メッツとトレーニング時間(サカミルの消費カロリー用) ----

/** ベンチプレス・スクワット・デッドリフト(ビッグ3)。メッツと、過去の記録の休憩が違う(ユーザー決定 2026-12-16) */
export const BIG3 = new Set(["bench_press", "barbell_squat", "deadlift"]);

/**
 * ビッグ3以外の、上の部位ごとのメッツ(ユーザー決定 2026-12-17)。
 * 胸・背中・脚は、大きな筋肉を複数の関節で動かす種目が多いので 4.0。肩・腕・腹筋は 3.5。
 * メッツ表(2024年版の身体活動のメッツ表)に部位ごとの値は無い。3.5 は「いろいろな種目を 8〜15 回」の値で、4.0 はそれをもとにした推定。
 */
export const MAJOR_METS: Readonly<Record<MajorPartId, number>> = { chest: 4.0, back: 4.0, legs: 4.0, shoulders: 3.5, arms: 3.5, abs: 3.5 };
/** 上の部位の分からない種目(消した自分の種目など)のメッツ */
export const DEFAULT_METS = 3.5;

/**
 * 種目のメッツ。ビッグ3は 5.0(ユーザー決定 2026-12-16。メッツ表の「スクワット・デッドリフトなど」)、ほかは上の部位ごと(MAJOR_METS)。
 * 部位は、本人が変えた部位で数える。表の値は、セットの間の休憩を含めた平均なので、休憩を含めたトレーニング時間に掛ける。
 */
export function exerciseMets(exerciseId: string, major: MajorPartId | null): number {
  if (BIG3.has(exerciseId)) return 5.0;
  return major ? MAJOR_METS[major] : DEFAULT_METS;
}

/** 時間の残っていない過去の記録の休憩(秒)。ビッグ3は4分(ユーザー決定 2026-12-16)、ほかは120秒(ユーザー決定 2026-12-17。前は90秒) */
export function pastRestSeconds(exerciseId: string): number {
  return BIG3.has(exerciseId) ? 240 : 120;
}

/** 1セットの動いている時間(秒)とみなす値(Claude の判断 2026-12-16。8〜12回 × 3〜4秒) */
export const WORK_SECONDS = 40;

export interface EnergySet {
  exerciseId: string;
  /** その種目の上の部位(メッツに使う)。分からなければ null */
  major: MajorPartId | null;
  /** 回数を入れた時刻(ミリ秒)。取り込んだ過去の記録は null */
  at: number | null;
  /** そのときに選んでいたタイマーの秒数 */
  restSeconds: number | null;
  /** セットの行を作った時刻(ミリ秒。トレーニング時間の起点) */
  createdAt?: number | null;
}

export interface DayEnergy {
  /** トレーニング時間(分) */
  minutes: number;
  /** その日のメッツ(種目ごとの時間で重みをつけた平均)。セットが無ければ null */
  mets: number | null;
}

/**
 * その日のトレーニング時間とメッツ(2026-12-16)。
 * - 時刻のあるセットは、時刻から出す(trainingMinutes。2026-12-31 から、最初のセットを作った時刻が起点)。
 * - 時刻の無いセット(取り込んだ過去の記録)は、1セット = 動いている時間 + 休憩 で数える。種目の間の休憩は足さない(ユーザー決定)。
 * - メッツは、1セットの時間(動いている時間 + 休憩)で重みをつけた、種目のメッツの平均(Claude の判断)。
 */
export function dayEnergy(sets: readonly EnergySet[]): DayEnergy {
  if (sets.length === 0) return { minutes: 0, mets: null };
  const timed = sets.filter((s) => s.at !== null).map((s) => ({ at: s.at!, restSeconds: s.restSeconds ?? 0, createdAt: s.createdAt ?? null }));
  const untimed = sets.filter((s) => s.at === null);
  const minutes = trainingMinutes(timed) + untimed.reduce((sum, s) => sum + (WORK_SECONDS + pastRestSeconds(s.exerciseId)) / 60, 0);
  let weight = 0;
  let total = 0;
  for (const s of sets) {
    const w = WORK_SECONDS + (s.restSeconds ?? pastRestSeconds(s.exerciseId));
    weight += w;
    total += w * exerciseMets(s.exerciseId, s.major);
  }
  return { minutes, mets: Math.round((total / weight) * 100) / 100 };
}
