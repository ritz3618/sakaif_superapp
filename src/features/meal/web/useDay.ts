/**
 * 1日の画面の状態(GET /day)。保存済みの内容をすぐ出してから、最新を裏で読む(引き継ぎメモ 0-5)。
 * 選んでいる人は端末に覚えておく(開き直しても、同じ人の画面になるように)。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { DayState } from "../shared/types";
import { loadCache, removeCache, saveCache } from "./format";

/**
 * 保存する1日の状態の名前。DayState の形を変えて、古い控えをそのまま出すと画面が落ちるときは、末尾の番号を上げる。
 * v1 → v2(2026-12-10): health を足した。古い版の控え(health が無い)を出して、1日の画面が真っ白になっていた。
 */
const CACHE_KEY = "meal-day-v2";
const OLD_CACHE_KEYS = ["meal-day-v1"];
const PERSON_KEY = "meal-person-v1";

let memory: DayState | null = null;

export function rememberedPerson(): number | null {
  return loadCache<number>(PERSON_KEY);
}

export function rememberPerson(id: number): void {
  saveCache(PERSON_KEY, id);
}

/** 追加・更新の応答(新しい1日の状態)を覚えておく(戻った先の画面が、すぐにそれを出せるように) */
export function storeDay(next: DayState): void {
  memory = next;
  saveCache(CACHE_KEY, next);
  for (const key of OLD_CACHE_KEYS) removeCache(key);
  rememberPerson(next.personId);
}

export function useDay(
  apiFetch: (path: string, init?: RequestInit) => Promise<Response>,
  date: string | null,
  personId: number | null,
) {
  const cached = memory ?? loadCache<DayState>(CACHE_KEY);
  const matches = (s: DayState | null) => !!s && (date === null || s.date === date) && (personId === null || s.personId === personId);
  const [state, setState] = useState<DayState | null>(() => (matches(cached) ? cached : null));
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);

  const apply = useCallback((next: DayState) => {
    storeDay(next);
    if (alive.current) setState(next);
  }, []);

  const reload = useCallback(async () => {
    const params = new URLSearchParams();
    if (date) params.set("date", date);
    if (personId) params.set("person", String(personId));
    try {
      const response = await apiFetch(`/day?${params}`);
      apply((await response.json()) as DayState);
      if (alive.current) setError(null);
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : String(e));
    }
  }, [apiFetch, apply, date, personId]);

  useEffect(() => {
    alive.current = true;
    void reload();
    const onVisible = () => {
      if (document.visibilityState === "visible") void reload();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive.current = false;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [reload]);

  return { state, error, reload, apply };
}
