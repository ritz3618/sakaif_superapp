/**
 * 食べた量(%)を選ぶ部品(13-3)。追加した時点は 100%。
 * プリセット(25・50・100・200%)と、カスタム(スライダー 1% 刻み + ±5・±10 のボタン)。数字キーの入力より押しやすくする。
 * グラムでの入力は、実装時に相談する項目(13-10)なので、まだ作っていない。
 */
import { useState } from "react";
import { RATIO_MAX, RATIO_MIN, scale } from "../shared/nutrition";
import type { Nutrients } from "../shared/types";
import { grams, kcal } from "./format";

const PRESETS = [25, 50, 100, 200];
const STEPS = [-10, -5, 5, 10];
const SLIDER_MAX = 300;

export function RatioPicker({ value, base, onChange }: { value: number; base: Nutrients; onChange(next: number): void }) {
  const [custom, setCustom] = useState(() => !PRESETS.includes(value));
  const clamp = (n: number) => Math.min(RATIO_MAX, Math.max(RATIO_MIN, Math.round(n)));
  const shown = scale(base, value);
  return (
    <div className="meal-ratio">
      <div className="meal-ratio__presets" role="group" aria-label="食べた量">
        {PRESETS.map((p) => (
          <button
            key={p}
            type="button"
            className={!custom && value === p ? "meal-ratio__preset meal-ratio__preset--on" : "meal-ratio__preset"}
            aria-pressed={!custom && value === p}
            onClick={() => {
              setCustom(false);
              onChange(p);
            }}
          >
            {p}%
          </button>
        ))}
        <button
          type="button"
          className={custom ? "meal-ratio__preset meal-ratio__preset--on" : "meal-ratio__preset"}
          aria-pressed={custom}
          onClick={() => setCustom(true)}
        >
          カスタム
        </button>
      </div>
      {custom && (
        <div className="meal-ratio__custom">
          <div className="meal-ratio__value">{value}%</div>
          <input
            type="range"
            className="meal-ratio__slider"
            min={RATIO_MIN}
            max={Math.max(SLIDER_MAX, value)}
            step={1}
            value={value}
            aria-label="食べた量(%)"
            onChange={(e) => onChange(clamp(Number(e.target.value)))}
          />
          <div className="meal-ratio__steps">
            {STEPS.map((s) => (
              <button key={s} type="button" className="button--secondary button--small" onClick={() => onChange(clamp(value + s))}>
                {s > 0 ? `+${s}` : s}
              </button>
            ))}
          </div>
        </div>
      )}
      <p className="meal-ratio__result">
        <strong>{kcal(shown.kcal)} kcal</strong>
        <span>
          P {grams(shown.protein)}g ・ F {grams(shown.fat)}g ・ C {grams(shown.carbs)}g
        </span>
      </p>
    </div>
  );
}
