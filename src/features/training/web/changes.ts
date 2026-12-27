/**
 * 記録が変わったことを知らせる(2026-12-27。人のタブの行の「今日のトレーニング時間」を、セットを入れたら更新するため)。
 * 画面が使う apiFetch を包み、GET 以外が成功したら知らせる。
 */
type ApiFetch = (path: string, init?: RequestInit) => Promise<Response>;

const listeners = new Set<() => void>();

/** GET 以外(セットの追加・直し・消すなど)が成功したら、知らせる apiFetch */
export function withChangeNotice(apiFetch: ApiFetch): ApiFetch {
  return async (path, init) => {
    const res = await apiFetch(path, init);
    const method = (init?.method ?? "GET").toUpperCase();
    if (method !== "GET" && res.ok) for (const l of listeners) l();
    return res;
  };
}

/** 記録が変わったら呼ばれる。戻り値で外す */
export function onTrainingChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
