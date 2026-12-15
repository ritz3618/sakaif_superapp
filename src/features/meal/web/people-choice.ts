/**
 * 記録する人の選び方(画面の部品から切り離した、純粋な関数。テストで確かめる)。
 */
import type { Person } from "../shared/types";

/** 選んだ人ごとの量。null は「上で選んだ量と同じ」 */
export type PeopleChoice = ReadonlyMap<number, number | null>;

export function initialChoice(personId: number | null): PeopleChoice {
  return new Map(personId === null ? [] : [[personId, null]]);
}

/**
 * 記録の画面を開いたときに選んでおく人: 開いていた人(その人の画面から記録するので、必ず入れる)と、
 * 前回いっしょに記録した人(2026-12-15 ユーザー指定。以前は前回の人だけで、開いていた人が入らないことがあった)。
 */
export function startChoice(saved: readonly number[], personId: number | null): PeopleChoice {
  const ids = new Set(saved);
  if (personId !== null) ids.add(personId);
  return new Map([...ids].map((id) => [id, null]));
}

/** 記録する人と量の並び(画面の人の並びの順) */
export function portionsOf(choice: PeopleChoice, people: readonly Person[], ratio: number): { personId: number; ratio: number }[] {
  return people.filter((p) => choice.has(p.id)).map((p) => ({ personId: p.id, ratio: choice.get(p.id) ?? ratio }));
}
