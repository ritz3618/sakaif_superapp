import { describe, expect, it } from "vitest";
import { topSet } from "../src/features/training/shared/calc";
import {
  CELEBRATION_MESSAGES,
  CELEBRATION_TTL_MS,
  celebrationMessage,
  clearCelebration,
  newlyWon,
  peekCelebration,
  queueCelebration,
  type Celebration,
} from "../src/features/training/web/celebrate";

const sample: Celebration = {
  date: "2026-12-10",
  exerciseName: "ベンチプレス",
  method: "weight",
  kind: "last",
  last: true,
  best: false,
  today: { weight: 60, reps: 11, oneRm: 82 },
  previous: { weight: 60, reps: 10 },
  prevBest: 90,
  message: "",
};

describe("勝ち条件の祝福(2026-12-27)", () => {
  it("開いたときに満たしていなかった条件を、新しく満たしたときだけ祝う。自己ベストが先", () => {
    const no = { last: false, best: false };
    expect(newlyWon(no, no)).toBeNull();
    expect(newlyWon(no, { last: true, best: false })).toBe("last");
    expect(newlyWon(no, { last: true, best: true })).toBe("best");
    // 前回超えはもう満たしていて、自己ベストを新しく満たした
    expect(newlyWon({ last: true, best: false }, { last: true, best: true })).toBe("best");
    // 開いたときにもう満たしていた
    expect(newlyWon({ last: true, best: false }, { last: true, best: false })).toBeNull();
    expect(newlyWon({ last: true, best: true }, { last: true, best: true })).toBeNull();
    // 直して満たさなくなった
    expect(newlyWon(no, no)).toBeNull();
  });

  it("預かりは、同じ日の画面が3秒以内に受け取る", () => {
    queueCelebration(sample, 1000);
    expect(peekCelebration("2026-12-11", 1500)).toBeNull();
    expect(peekCelebration("2026-12-10", 1500)).toBe(sample);
    // 見ただけでは消えない(消すのは clearCelebration)
    expect(peekCelebration("2026-12-10", 1600)).toBe(sample);
    clearCelebration();
    expect(peekCelebration("2026-12-10", 1700)).toBeNull();
    queueCelebration(sample, 1000);
    expect(peekCelebration("2026-12-10", 1000 + CELEBRATION_TTL_MS + 1)).toBeNull();
    // 期限が切れたら消える
    expect(peekCelebration("2026-12-10", 1001)).toBeNull();
  });

  it("文面は10個ずつで、種目の名前を差し込み、直前と同じものは避ける", () => {
    expect(CELEBRATION_MESSAGES.best).toHaveLength(10);
    expect(CELEBRATION_MESSAGES.last).toHaveLength(10);
    const a = celebrationMessage("best", "ベンチプレス", () => 0.15);
    const b = celebrationMessage("best", "ベンチプレス", () => 0.15);
    expect(a).not.toBe(b);
    for (let i = 0; i < 20; i++) expect(celebrationMessage("last", "スクワット")).not.toMatch(/\{|\}/);
    expect(CELEBRATION_MESSAGES.best.some((m) => m.includes("{種目}"))).toBe(true);
  });

  it("今日のいちばんのセットは、推定1RM が最大のセット。回数が無ければ null", () => {
    const ex = { method: "weight" as const };
    expect(topSet(ex, [{ weight: 60, reps: null, bodyKg: null }])).toBeNull();
    const top = topSet(ex, [
      { weight: 60, reps: 10, bodyKg: null },
      { weight: 62.5, reps: 10, bodyKg: null },
      { weight: 50, reps: 12, bodyKg: null },
    ]);
    expect(top).toMatchObject({ weight: 62.5, reps: 10 });
    expect(top!.oneRm).toBeGreaterThan(62.5);
  });
});
