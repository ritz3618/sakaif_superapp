/**
 * 記録する人のタブ(2026-12-19)。家族が2人以上いるときだけ出す。サカミルの人のタブと同じ形。
 * 下にスクロールしても、だれの記録を見ているか分かるように、共通ヘッダーのすぐ下に付けておく。
 * 本人以外を選んでいるときは、タブの帯を筋トレの色にして、本人の記録と見間違えないようにする。
 * 右端に、選んでいる人の今日のトレーニング時間(2026-12-27 ユーザー依頼)。セットを入れたり消したりしたら読み直す。
 * 2026-12-29(ユーザー依頼): 設定の目安のトレーニング時間があれば「あと何分(今日何分)」。超えたら「何分超過」を赤で。
 * 2026-12-31(ユーザー決定): その日の最初の記録から数え、トレーニング中(最後の入力から30分以内)は今まで数える。
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { onTrainingChange } from "./changes";
import { liveTrainingMinutes, SESSION_GAP_MS } from "../shared/calc";
import { minutesLabel, timeLeft } from "./format";
import { selectPerson, type TrainingPerson } from "./person";

type ApiFetch = (path: string, init?: RequestInit) => Promise<Response>;

interface TodayTime {
  /** 記録した分(最後のセット + タイマーの秒数まで) */
  minutes: number;
  /** 目安のトレーニング時間(分。設定。null は目安なし) */
  targetMinutes: number | null;
  /** その日の最初の記録と、最後に回数を入れた時刻(ミリ秒。2026-12-31) */
  startAt: number | null;
  lastAt: number | null;
}

/** トレーニング中(最後の入力から30分以内)は、今までの時間を出す。30秒ごとに描き直す(2026-12-31 ユーザー決定) */
function useLiveMinutes(time: TodayTime | null): number | null {
  const [now, setNow] = useState(() => Date.now());
  const live = time !== null && time.lastAt !== null && now - time.lastAt < SESSION_GAP_MS;
  useEffect(() => {
    setNow(Date.now());
    if (!live) return;
    const t = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, [live, time]);
  return time === null ? null : liveTrainingMinutes(time.minutes, time.startAt, time.lastAt, now);
}

/** 今日のトレーニング時間と目安(読み込み中・読めないときは null) */
function useTodayTime(apiFetch: ApiFetch): TodayTime | null {
  const [time, setTime] = useState<TodayTime | null>(null);
  useEffect(() => {
    let alive = true;
    setTime(null);
    const load = () =>
      apiFetch("/today-time")
        .then((r) => (r.ok ? (r.json() as Promise<TodayTime>) : null))
        .then((b) => alive && b && setTime({ minutes: b.minutes, targetMinutes: b.targetMinutes ?? null, startAt: b.startAt ?? null, lastAt: b.lastAt ?? null }))
        .catch(() => undefined);
    void load();
    const off = onTrainingChange(() => void load());
    // 日付が変わった・ほかの端末で記録した・設定で目安を変えた、のために、前に出たときも読み直す
    const onVisible = () => document.visibilityState === "visible" && void load();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      off();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [apiFetch]);
  return time;
}

function TimeLabel({ minutes, targetMinutes }: { minutes: number; targetMinutes: number | null }) {
  const left = targetMinutes === null ? null : timeLeft(minutes, targetMinutes);
  if (!left) {
    return (
      <span className="training-people__time" aria-label={`今日のトレーニング時間 ${minutesLabel(minutes)}`}>
        <span className="training-people__time-sub">今日</span>
        {minutesLabel(minutes)}
      </span>
    );
  }
  const main = left.over ? `${minutesLabel(left.minutes)}超過` : `あと${minutesLabel(left.minutes)}`;
  return (
    <span className="training-people__time" aria-label={`目安まで${main}、今日のトレーニング時間 ${minutesLabel(minutes)}`}>
      <span className={left.over ? "training-people__time-main training-people__time-main--over" : "training-people__time-main"}>{main}</span>
      <span className="training-people__time-sub">(今日{minutesLabel(minutes)})</span>
    </span>
  );
}

export function PersonTabs({ family, current, apiFetch }: { family: TrainingPerson[]; current: TrainingPerson | null; apiFetch: ApiFetch }) {
  const time = useTodayTime(apiFetch);
  const minutes = useLiveMinutes(time);
  const nav = useRef<HTMLElement>(null);
  const [compact, setCompact] = useState(false);
  // 行に入りきらなければ詰める。詰めない形で測り直す(画面の幅・時間・選んだ人が変わったとき)
  useLayoutEffect(() => {
    const el = nav.current;
    if (!el) return;
    const measure = () => {
      el.classList.remove("training-people--compact");
      const over = el.scrollWidth > el.clientWidth + 1;
      if (over) el.classList.add("training-people--compact");
      setCompact(over);
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [time, minutes, current, family]);
  const classes = ["training-people", current && !current.self && "training-people--other", compact && "training-people--compact"].filter(Boolean).join(" ");
  return (
    <nav ref={nav} className={classes} aria-label="記録する人" data-noswipe>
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
        {time && minutes !== null && <TimeLabel minutes={minutes} targetMinutes={time.targetMinutes} />}
      </span>
    </nav>
  );
}
