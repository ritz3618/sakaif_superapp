/**
 * ウィジェットの押し先(2026-12-19)。ウィジェットの更新は数分〜十数分遅れるので、行き先は押したときに調べる。
 * 記録する日(0時をまたいで続けていれば前の日。ホームの「トレーニング追加」と同じ)の種目の選択を開く。
 * ?part=<上の部位> があれば、その部位の所で開く(ウィジェットの部位の枠)。
 * (「続き」ボタン用の last は、2026-12-19 ユーザー決定「続きボタンも不要」でやめた)
 * 履歴に残さないよう、URL を置き換える(戻るでここに戻って、また飛ばないように)。
 * ウィジェットからは、いつも本人の記録として開く(ウィジェットは本人の分なので。開いたままのアプリが家族のタブでも、本人に戻す)。
 */
import { useEffect, useState } from "react";
import type { HomeState } from "../shared/types";
import { isMajorPart } from "../shared/exercises";
import { selectSelf } from "./person";

type ApiFetch = (path: string, init?: RequestInit) => Promise<Response>;

function replaceTo(path: string): void {
  window.history.replaceState(null, "", path);
  // 共通の画面の切り替えは popstate を聞いているので、それで今の URL の画面に変わる
  window.dispatchEvent(new PopStateEvent("popstate"));
}

export function GoView({ apiFetch, featureId }: { apiFetch: ApiFetch; featureId: string }) {
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    selectSelf();
    let alive = true;
    const go = async () => {
      const home = (await (await apiFetch("/home")).json()) as HomeState;
      const part = new URLSearchParams(window.location.search).get("part");
      return `/${featureId}/day/${home.activeDate}/select/${part && isMajorPart(part) ? `?part=${part}` : ""}`;
    };
    go()
      .then((path) => alive && replaceTo(path))
      .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [apiFetch, featureId]);
  return error ? <p className="message message--error">{error}</p> : <p className="message">開いています…</p>;
}
