/**
 * 記録する人のタブ(2026-12-19)。家族が2人以上いるときだけ出す。サカミルの人のタブと同じ形。
 * 下にスクロールしても、だれの記録を見ているか分かるように、共通ヘッダーのすぐ下に付けておく。
 * 本人以外を選んでいるときは、タブの帯を筋トレの色にして、本人の記録と見間違えないようにする。
 * 右端に、選んでいる人の今日のトレーニング時間(2026-12-27 ユーザー依頼)。セットを入れたり消したりしたら読み直す。
 */
import { useEffect, useState } from "react";
import { onTrainingChange } from "./changes";
import { minutesLabel } from "./format";
import { selectPerson, type TrainingPerson } from "./person";

type ApiFetch = (path: string, init?: RequestInit) => Promise<Response>;

/** 今日のトレーニング時間(分。読み込み中・読めないときは null) */
function useTodayMinutes(apiFetch: ApiFetch): number | null {
  const [minutes, setMinutes] = useState<number | null>(null);
  useEffect(() => {
    let alive = true;
    setMinutes(null);
    const load = () =>
      apiFetch("/today-time")
        .then((r) => (r.ok ? (r.json() as Promise<{ minutes: number }>) : null))
        .then((b) => alive && b && setMinutes(b.minutes))
        .catch(() => undefined);
    void load();
    const off = onTrainingChange(() => void load());
    // 日付が変わった・ほかの端末で記録した、のために、前に出たときも読み直す
    const onVisible = () => document.visibilityState === "visible" && void load();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      off();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [apiFetch]);
  return minutes;
}

export function PersonTabs({ family, current, apiFetch }: { family: TrainingPerson[]; current: TrainingPerson | null; apiFetch: ApiFetch }) {
  const minutes = useTodayMinutes(apiFetch);
  return (
    <nav className={current && !current.self ? "training-people training-people--other" : "training-people"} aria-label="記録する人" data-noswipe>
      {family.map((p) => {
        const on = current?.id === p.id;
        return (
          <button key={p.id} type="button" className={on ? "training-person training-person--on" : "training-person"} aria-current={on} onClick={() => selectPerson(p.id)}>
            {p.self ? "自分" : p.name}
          </button>
        );
      })}
      <span className="training-people__end">
        {current && !current.self && <span className="training-people__note">{current.name}の記録</span>}
        {minutes !== null && (
          <span className="training-people__time" aria-label={`今日のトレーニング時間 ${minutesLabel(minutes)}`}>
            <span className="training-people__time-label">今日</span>
            {minutesLabel(minutes)}
          </span>
        )}
      </span>
    </nav>
  );
}
