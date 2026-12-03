/**
 * ウィジェットから預かった「次に開く画面」へ移る(2026-12-03 ユーザー決定。引き継ぎメモ 12 節)。
 * iPhone は webapp:// の後ろのパスを使わないので、ウィジェットを押すと Scriptable がサーバーに開く画面を伝え、
 * SABU6 は開いたとき・前に出たときにそれを受け取って移る(預かりは1回だけで、押してから1分まで)。
 */
import { useEffect } from "react";
import { apiJson } from "./api";
import { navigate } from "./router";

async function checkPending(): Promise<void> {
  try {
    const { path } = await apiJson<{ path: string | null }>("/api/core/widget/navigate");
    if (path && path !== window.location.pathname) navigate(path);
  } catch {
    // ログインが切れているときなどは、何もしない
  }
}

export function useWidgetNavigation(): void {
  useEffect(() => {
    void checkPending();
    const onVisible = () => {
      if (document.visibilityState === "visible") void checkPending();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);
}
