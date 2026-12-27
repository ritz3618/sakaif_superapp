/**
 * 今日の勝ち条件を満たしたときの祝福(2026-12-27 ユーザー依頼「各種目で記録し、左上の『その日』で戻るとき、
 * 今日の勝ち条件を満たしていたら、祝福するメッセージをポップアップで出す」)。
 * Claude の判断:
 * - 種目の画面を開いたあいだに、新しく満たしたときだけ出す(開いたときにもう満たしていた条件では出さない。
 *   開き直すたびに同じ祝福が出ないように)。戻る前に回数を直して満たさなくなったら出さない。
 * - 種目の画面を離れるときに預け、その日の画面が開いたときに受け取って出す(左上の「その日」でも、払って戻っても)。
 *   預かりは同じ日の画面だけが、3秒以内に受け取る(ほかの画面へ移ったときに、あとで急に出ないように)。
 * - 自己ベスト更新と前回超えを両方満たしたら、自己ベストの祝福にして、前回超えも並べる。
 * - 文面はさぶろーの口調で、10個から選ぶ(通知の文面と同じ型。直前と同じものは避ける)。
 */
import { useEffect, useState } from "react";
import { fillTemplate, pickPattern } from "../../../core/shared/messages";
import type { RecordMethod } from "../shared/exercises";

export interface Celebration {
  date: string;
  exerciseName: string;
  method: RecordMethod;
  /** いちばん大きい祝福(自己ベストが先) */
  kind: "best" | "last";
  last: boolean;
  best: boolean;
  /** 今日のいちばんのセットと、前回のいちばんのセット */
  today: { weight: number | null; reps: number; oneRm: number | null };
  previous: { weight: number | null; reps: number };
  /** この日より前の自己ベスト(推定1RM) */
  prevBest: number | null;
  /** さぶろーのひとこと */
  message: string;
}

/** 預かりを受け取れる時間(種目の画面を離れてから) */
export const CELEBRATION_TTL_MS = 3000;

export const CELEBRATION_MESSAGES = {
  best: [
    "自己ベスト更新だよ🏆 ﾎﾞｸ、ちゃんと見てたよ👀",
    "新記録！🎉 {種目}、強くなってるね💪",
    "やったね✨ 今日のキミは、これまでで一番強いよ🔥",
    "ﾎﾞｸもびっくり😳 {種目}の自己ベスト更新だよ！",
    "記録更新おめでとう🎊 百獣の王のﾎﾞｸも認めるよ🦕",
    "{種目}、ついに超えたね🏆 積み重ねの勝ちだよ📈",
    "ﾋﾟﾋﾟｯ📣 新記録の音だよ！おめでとう🎉",
    "今日の勝ち、取ったね🏆 ﾎﾞｸ、メモしておいたよ📝",
    "自己ベストって最高だね✨ しっかり休んで、次も更新しよ😴",
    "{種目}の新しい景色だよ⛰️ おめでとう🎉",
  ],
  last: [
    "前回を超えたね🎉 ﾎﾞｸ、ちゃんと見てたよ👀",
    "{種目}、前回より1歩前進だよ👣💪",
    "今日の勝ち、取ったね🏆",
    "前回のキミに勝ったよ✨ その調子🔥",
    "ちょっとずつが一番強いよ📈 ﾎﾞｸも応援してるよ📣",
    "{種目}で前回超え！ﾎﾞｸも隣でガッツポーズだよ✊",
    "よくやったね🎊 この積み重ねが自己ベストにつながるよ🏆",
    "前回超え達成✅ 百獣の王のﾎﾞｸも感心してるよ🦕",
    "ﾋﾟﾋﾟｯ📣 前回超えの合図だよ！",
    "今日も前に進めたね✨ 水を飲んで、次の種目いこ🥤",
  ],
} as const;

const previousPattern: Record<Celebration["kind"], number | null> = { best: null, last: null };

/** さぶろーのひとこと(直前と同じパターンは避ける) */
export function celebrationMessage(kind: Celebration["kind"], exerciseName: string, random: () => number = Math.random): string {
  const bodies = CELEBRATION_MESSAGES[kind];
  const i = pickPattern(bodies.length, previousPattern[kind], random);
  previousPattern[kind] = i;
  return fillTemplate(bodies[i]!, { 種目: exerciseName });
}

/** 開いたときに満たしていたか(基準)と、離れるときに満たしているか。新しく満たした条件があれば、祝福の種類 */
export function newlyWon(base: { last: boolean; best: boolean }, now: { last: boolean; best: boolean }): Celebration["kind"] | null {
  const best = now.best && !base.best;
  const last = now.last && !base.last;
  if (!best && !last) return null;
  return now.best ? "best" : "last";
}

let pending: { celebration: Celebration; at: number } | null = null;
const listeners = new Set<() => void>();

/** 種目の画面を離れるときに預ける(回数の保存の返事を待ったときは、その日の画面が開いたあとに届く) */
export function queueCelebration(celebration: Celebration, now = Date.now()): void {
  pending = { celebration, at: now };
  for (const l of listeners) l();
}

/** その日の画面: 開いたときと、開いているあいだに届いた祝福を出す */
export function useCelebration(date: string): [Celebration | null, () => void] {
  const [shown, setShown] = useState<Celebration | null>(() => peekCelebration(date));
  useEffect(() => {
    const take = () => {
      const c = peekCelebration(date);
      if (!c) return;
      clearCelebration();
      setShown(c);
    };
    take();
    listeners.add(take);
    return () => void listeners.delete(take);
  }, [date]);
  return [shown, () => setShown(null)];
}

/** その日の画面が開いたときに見る(消さない。消すのは clearCelebration) */
export function peekCelebration(date: string, now = Date.now()): Celebration | null {
  if (!pending) return null;
  if (now - pending.at > CELEBRATION_TTL_MS) {
    pending = null;
    return null;
  }
  return pending.celebration.date === date ? pending.celebration : null;
}

export function clearCelebration(): void {
  pending = null;
}
