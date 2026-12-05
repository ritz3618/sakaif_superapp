/**
 * 機能の画面が、共通ヘッダーの左上の戻るボタンの行き先を決める仕組み(引き継ぎメモ 14 節)。
 * 何もしなければ、機能の中の画面からは、その機能のトップへ戻る。
 * 機能のトップではない画面で、もっとふさわしい戻り先(例: 開いていた日の画面)があれば、useBackLink で渡す。
 */
import { createContext, useContext, useEffect } from "react";

export interface BackTarget {
  href: string;
  /** 戻る先の名前。省略すると機能の名前 */
  label?: string;
}

export const BackLinkContext = createContext<(target: BackTarget | null) => void>(() => {});

/** この画面を開いている間だけ、左上の戻るボタンの行き先を変える(画面を離れると元に戻る。null なら変えない) */
export function useBackLink(target: BackTarget | null): void {
  const set = useContext(BackLinkContext);
  const href = target?.href ?? null;
  const label = target?.label ?? null;
  useEffect(() => {
    // null なら何もしない(画面の中に部品として置かれたときに、外側の画面が決めた行き先を消さないように)
    if (href === null) return;
    set({ href, ...(label === null ? {} : { label }) });
    return () => set(null);
  }, [set, href, label]);
}
