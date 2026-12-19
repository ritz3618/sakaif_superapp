/**
 * だれの記録を開いているか(2026-12-19。ユーザー決定「家族分も切り替えて記録できるように。デフォルトではそれぞれ自分が表示される」)。
 * 選んだ人は、画面のあいだ(このモジュール)だけで覚える。開き直すと、本人に戻る。
 * 本人以外を選んでいるときは、API にヘッダー X-Training-Person を付けて送る(サーバーの server/person.ts が記録の持ち主を入れ替える)。
 */
import { useEffect, useState } from "react";
import { resetCatalog } from "./catalog";

type ApiFetch = (path: string, init?: RequestInit) => Promise<Response>;

export interface TrainingPerson {
  id: number;
  name: string;
  self: boolean;
}

/** null は本人 */
let selected: number | null = null;
let family: TrainingPerson[] | null = null;
let familyLoad: Promise<void> | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const l of listeners) l();
}

/** 本人の記録を開いているか(人を切り替えると画面を作り直すので、描くときに読めばよい) */
export function isSelfSelected(): boolean {
  return selected === null;
}

/** 記録する人を選ぶ。本人を選んだら null に戻す */
export function selectPerson(id: number): void {
  const next = family?.find((p) => p.id === id)?.self ? null : id;
  if (next === selected) return;
  selected = next;
  // 種目の一覧は人ごと(自分で足した種目・部位の分け方)。読み直させる
  resetCatalog();
  emit();
}

/** 本人に戻す(設定画面を開いたとき) */
export function selectSelf(): void {
  if (selected === null) return;
  selected = null;
  resetCatalog();
  emit();
}

function loadFamily(apiFetch: ApiFetch): Promise<void> {
  familyLoad ??= apiFetch("/family")
    .then((r) => r.json() as Promise<{ people: TrainingPerson[] }>)
    .then((b) => {
      family = b.people;
      emit();
    })
    .catch(() => {
      // 読めなければ、切り替えを出さない(本人の記録はそのまま使える)
      family = [];
      emit();
    });
  return familyLoad;
}

/** 家族の一覧(読み込み中は null)と、選んでいる人(null は本人) */
export function useTrainingPerson(apiFetch: ApiFetch): { family: TrainingPerson[] | null; selected: number | null; current: TrainingPerson | null } {
  const [, setTick] = useState(0);
  useEffect(() => {
    const l = () => setTick((n) => n + 1);
    listeners.add(l);
    if (!family) void loadFamily(apiFetch);
    return () => void listeners.delete(l);
  }, [apiFetch]);
  const current = selected === null ? (family?.find((p) => p.self) ?? null) : (family?.find((p) => p.id === selected) ?? null);
  return { family, selected, current };
}

/** 選んでいる人の分を読み書きする apiFetch(本人なら元のまま) */
export function apiFetchFor(apiFetch: ApiFetch, person: number | null): ApiFetch {
  if (person === null) return apiFetch;
  // 共通の apiFetch はヘッダーをオブジェクトとして広げるので、Headers ではなくオブジェクトで渡す
  return (path, init) => apiFetch(path, { ...init, headers: { ...(init?.headers as Record<string, string> | undefined), "X-Training-Person": String(person) } });
}
