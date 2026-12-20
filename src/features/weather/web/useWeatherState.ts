/**
 * 画面の状態(GET /state)を読む。保存済みの内容をすぐ出してから、最新を裏で読む(引き継ぎメモ 0-5)。
 * 前回の内容は、画面を移るあいだはメモリに、開き直したときのために localStorage にも置く。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { WeatherState } from "../shared/types";
import { loadCache, saveCache } from "./format";

const CACHE_KEY = "weather-state-v1";
/** 画面を開いているあいだ、読み直す間隔 */
const RELOAD_MS = 5 * 60 * 1000;

let memory: WeatherState | null = null;

export interface WeatherStateHook {
  state: WeatherState | null;
  error: string | null;
  loading: boolean;
  reload(): Promise<void>;
  /** POST などの応答(新しい状態)をそのまま使う */
  apply(next: WeatherState): void;
  /** 状態の一部だけを書き換える(症状の記録など) */
  patch(change: Partial<WeatherState>): void;
}

export function useWeatherState(apiFetch: (path: string, init?: RequestInit) => Promise<Response>): WeatherStateHook {
  const [state, setState] = useState<WeatherState | null>(() => memory ?? loadCache<WeatherState>(CACHE_KEY));
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const alive = useRef(true);

  const apply = useCallback((next: WeatherState) => {
    memory = next;
    saveCache(CACHE_KEY, next);
    if (alive.current) setState(next);
  }, []);

  const patch = useCallback((change: Partial<WeatherState>) => {
    setState((current) => {
      if (!current) return current;
      const next = { ...current, ...change };
      memory = next;
      saveCache(CACHE_KEY, next);
      return next;
    });
  }, []);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const response = await apiFetch("/state");
      apply((await response.json()) as WeatherState);
      if (alive.current) setError(null);
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [apiFetch, apply]);

  useEffect(() => {
    alive.current = true;
    void reload();
    // 見えていないあいだは読まない(見えるようになったら onVisible が読み直す。2026-12-20)
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void reload();
    }, RELOAD_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void reload();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive.current = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [reload]);

  return { state, error, loading, reload, apply, patch };
}
