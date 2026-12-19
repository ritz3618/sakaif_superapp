/**
 * 本人の種目の一覧を、画面のあいだで使い回す(2026-12-16)。
 * 最初に1回だけ読み、種目を足したり部位を変えたりしたら、サーバーの返した一覧に入れ替える。
 */
import { useEffect, useState } from "react";
import { buildCatalog, type Catalog, type CatalogData } from "../shared/catalog";

type ApiFetch = (path: string, init?: RequestInit) => Promise<Response>;

let current: Catalog | null = null;
let pending: Promise<void> | null = null;
const listeners = new Set<(c: Catalog) => void>();

export function setCatalogData(data: CatalogData): Catalog {
  current = buildCatalog(data);
  for (const l of listeners) l(current);
  return current;
}

/** 記録する人を切り替えたとき、読み直させる(読み込み中の分は捨てる) */
export function resetCatalog(): void {
  current = null;
  pending = null;
  generation += 1;
}

let generation = 0;

function load(apiFetch: ApiFetch): Promise<void> {
  const gen = generation;
  pending ??= apiFetch("/catalog")
    .then((r) => r.json() as Promise<CatalogData>)
    .then((data) => {
      if (gen === generation) setCatalogData(data);
    })
    .finally(() => {
      pending = null;
    });
  return pending;
}

/** 本人の種目の一覧(読み込み中は null) */
export function useCatalog(apiFetch: ApiFetch): { catalog: Catalog | null; error: string | null } {
  const [catalog, setCatalog] = useState<Catalog | null>(current);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    listeners.add(setCatalog);
    if (!current) load(apiFetch).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
    return () => void listeners.delete(setCatalog);
  }, [apiFetch]);
  return { catalog, error };
}

/** 変更を送り、返ってきた一覧に入れ替える。エラーならその文を投げる */
export async function sendCatalogChange(apiFetch: ApiFetch, path: string, init: RequestInit): Promise<{ id?: string; catalog: CatalogData }> {
  const r = await apiFetch(path, init);
  const body = (await r.json()) as { id?: string; catalog?: CatalogData; error?: string };
  if (!r.ok || !body.catalog) throw new Error(body.error ?? `エラー(${r.status})`);
  setCatalogData(body.catalog);
  return { id: body.id, catalog: body.catalog };
}
