/**
 * 筋トレ記録の計算(画面にもサーバーにも依らない純粋な計算。テストで確かめる)。
 * 決まりは筋トレ記録のメモの「決まったこと」(2026-12-15 ユーザー採用)。
 */
import type { BodyPartId, Exercise, RecordMethod } from "./exercises";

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
    case "weight":
    case "dumbbell":
      return w * set.reps;
    case "unilateral":
      return w * set.reps * 2;
    case "bodyweight":
    case "bodyweight_unilateral": {
      if (set.bodyKg === null || set.bodyKg === undefined) return null;
      const lifted = set.bodyKg * (set.bodyFactor ?? 1) + w;
      return lifted * set.reps * (set.method === "bodyweight_unilateral" ? 2 : 1);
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
 */
export function estimate1RM(weight: number, reps: number): number {
  if (weight <= 0 || reps <= 0) return 0;
  return weight * (1 + reps / 40);
}

/** 推定1RM から、n 回できる重さ(RM の早見表) */
export function weightForReps(oneRm: number, reps: number): number {
  return oneRm / (1 + reps / 40);
}

// ---- 部位ごとのセット数 ----

/** 種目ごとのセット数から、部位ごとのセット数を出す(種目は1つの部位だけに数える。ユーザー決定 2026-12-15) */
export function setsByPart(sets: readonly { exercise: Pick<Exercise, "part">; count: number }[]): Map<BodyPartId, number> {
  const result = new Map<BodyPartId, number>();
  for (const { exercise, count } of sets) result.set(exercise.part, (result.get(exercise.part) ?? 0) + count);
  return result;
}

// ---- トレーニング時間 ----

/** 最後の入力から、この時間空いたら終わったとみなす(ユーザー決定 2026-12-15) */
export const SESSION_GAP_MS = 30 * 60 * 1000;

export interface DoneSet {
  /** 回数を入れた時刻(ミリ秒) */
  at: number;
  /** そのときに選んでいたタイマーの秒数 */
  restSeconds: number;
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

/** その日のトレーニング時間(分。各回の合計) */
export function trainingMinutes(sets: readonly DoneSet[]): number {
  return trainingSessions(sets).reduce((sum, s) => sum + s.minutes, 0);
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
