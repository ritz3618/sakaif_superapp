/**
 * 今日の勝ち条件を満たしたときのポップアップ(2026-12-27。celebrate.ts)。
 * 紙吹雪を少し散らす(動きを減らす設定のときは止める)。背景か「やったね」で閉じる。
 */
import { useEffect, useRef } from "react";
import type { Celebration } from "./celebrate";
import { kg } from "./format";

const CONFETTI = 18;

function setText(c: Celebration, s: { weight: number | null; reps: number }): string {
  if (c.method === "time") return `${s.reps}秒`;
  const w = c.method.startsWith("bodyweight") ? (s.weight ? `自重+${kg(s.weight)}kg` : "自重") : `${kg(s.weight ?? 0)}kg`;
  return `${w} × ${s.reps}回`;
}

const rm = (v: number) => `${kg(Math.round(v * 10) / 10)}kg`;

export function CelebrationDialog({ celebration: c, onClose }: { celebration: Celebration; onClose(): void }) {
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => button.current?.focus(), []);
  const best = c.kind === "best";
  return (
    <div className="training-cele" role="dialog" aria-modal="true" aria-labelledby="training-cele-title" onClick={onClose}>
      <div className="training-cele__confetti" aria-hidden="true">
        {Array.from({ length: CONFETTI }, (_, i) => (
          <span key={i} style={{ "--i": i } as React.CSSProperties} />
        ))}
      </div>
      <div className="training-cele__panel" onClick={(e) => e.stopPropagation()}>
        <div className="training-cele__icon" aria-hidden="true">
          {best ? "🏆" : "🎉"}
        </div>
        <h2 id="training-cele-title">{best ? "自己ベスト更新！" : "前回超え！"}</h2>
        <p className="training-cele__exercise">{c.exerciseName}</p>
        <dl className="training-cele__facts">
          <div>
            <dt>今日のいちばん</dt>
            <dd>{setText(c, c.today)}</dd>
          </div>
          {best && c.today.oneRm !== null && c.prevBest !== null ? (
            <div>
              <dt>推定1RM</dt>
              <dd>
                {rm(c.today.oneRm)} <small>(これまで {rm(c.prevBest)})</small>
              </dd>
            </div>
          ) : (
            <div>
              <dt>前回のいちばん</dt>
              <dd>{setText(c, c.previous)}</dd>
            </div>
          )}
        </dl>
        <ul className="training-cele__marks">
          <li className={c.last ? "training-cele__mark--on" : undefined}>{c.last ? "✓" : "・"} 前回超え</li>
          {c.prevBest !== null && <li className={c.best ? "training-cele__mark--on" : undefined}>{c.best ? "🏆" : "・"} 自己ベスト</li>}
        </ul>
        <p className="training-cele__message">{c.message}</p>
        <button ref={button} type="button" className="training-cele__ok" onClick={onClose}>
          やったね
        </button>
      </div>
    </div>
  );
}
