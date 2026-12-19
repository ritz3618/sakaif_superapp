/**
 * 食べた量を選ぶ部品(13-3)。追加した時点は 100%。
 * % で選ぶ: プリセット(25・50・100・200%)と、カスタム(数字の入力 + スライダー 1% 刻み + ±5・±10 のボタン)。
 * カスタムは初めから開いておき、% は数字でも入れられる(2026-12-19 ユーザー指定。以前は「カスタム」を押して開いた)。
 * g で入れる: 基準量のグラム数が分かる食品だけ、% と g を切り替えられる(13-13)。g は数字で入れ、±1・±10 のボタンも付ける。
 * 基準量が「100g」のようにグラムの食品(食品成分表など)は、g で開く。記録には % で持つ(0.1% 単位)。
 */
import { useState } from "react";
import { gramsToRatio, RATIO_MAX, RATIO_MIN, ratioToGrams, scale } from "../shared/nutrition";
import type { Nutrients } from "../shared/types";
import { grams, kcal } from "./format";

const PRESETS = [25, 50, 100, 200];
const STEPS = [-10, -5, 5, 10];
const GRAM_STEPS = [-10, -1, 1, 10];
const SLIDER_MAX = 300;

type Unit = "%" | "g";

/** 基準量がグラムそのもの(「100g」など)か */
function isGramLabel(label: string | undefined): boolean {
  return !!label && /^\d+(\.\d+)?\s*g$/i.test(label.trim());
}

/** グラムの表示(小数1桁まで。整数なら整数) */
export function gramText(value: number): string {
  return String(Math.round(value * 10) / 10);
}

/** 量の短い表示: グラムが分かれば「150g」、分からなければ「1杯 × 50%」 */
export function amountText(ratio: number, baseLabel: string, baseGrams: number | null): string {
  const g = ratioToGrams(ratio, baseGrams);
  return g !== null ? `${gramText(g)}g` : `${baseLabel} × ${ratio}%`;
}

export function RatioPicker({
  value,
  base,
  baseGrams = null,
  baseLabel,
  onChange,
}: {
  value: number;
  base: Nutrients;
  /** 基準量のグラム数(分かれば g でも入れられる) */
  baseGrams?: number | null;
  baseLabel?: string;
  onChange(next: number): void;
}) {
  const gramBase = baseGrams && baseGrams > 0 ? baseGrams : null;
  const canGram = gramBase !== null;
  const [unit, setUnit] = useState<Unit>(() => (canGram && isGramLabel(baseLabel) ? "g" : "%"));
  // % の数字の入力中の文字(入力中でなければ null で、今の値を出す)
  const [percentDraft, setPercentDraft] = useState<string | null>(null);
  const [draft, setDraft] = useState(() => (canGram ? gramText(ratioToGrams(value, baseGrams) ?? 0) : ""));
  const clamp = (n: number) => Math.min(RATIO_MAX, Math.max(RATIO_MIN, Math.round(n)));
  const shown = scale(base, value);
  const currentGrams = ratioToGrams(value, baseGrams);

  const setGrams = (g: number) => {
    if (gramBase === null) return;
    const next = gramsToRatio(Math.max(0.1, g), gramBase);
    setDraft(gramText(ratioToGrams(next, baseGrams) ?? g));
    onChange(next);
  };

  return (
    <div className="meal-ratio">
      {canGram && (
        <div className="meal-ratio__units" role="group" aria-label="入れ方">
          {(["g", "%"] as const).map((u) => (
            <button
              key={u}
              type="button"
              className={unit === u ? "meal-ratio__unit meal-ratio__unit--on" : "meal-ratio__unit"}
              aria-pressed={unit === u}
              onClick={() => {
                setUnit(u);
                if (u === "g") setDraft(gramText(currentGrams ?? 0));
              }}
            >
              {u === "g" ? "グラム" : "割合(%)"}
            </button>
          ))}
        </div>
      )}
      {unit === "g" && gramBase !== null ? (
        <div className="meal-ratio__custom">
          <label className="meal-ratio__gram">
            <input
              type="number"
              inputMode="decimal"
              min={0.1}
              step="any"
              value={draft}
              aria-label="食べた量(g)"
              onChange={(e) => {
                setDraft(e.target.value);
                const g = Number(e.target.value);
                if (gramBase !== null && e.target.value.trim() !== "" && Number.isFinite(g) && g > 0) onChange(gramsToRatio(g, gramBase));
              }}
            />
            <span>g</span>
          </label>
          <div className="meal-ratio__steps">
            {GRAM_STEPS.map((s) => (
              <button key={s} type="button" className="button--secondary button--small" onClick={() => setGrams((currentGrams ?? 0) + s)}>
                {s > 0 ? `+${s}g` : `${s}g`}
              </button>
            ))}
          </div>
          <p className="note">
            {isGramLabel(baseLabel) ? baseLabel : `${baseLabel ?? "基準量"}(${gramText(gramBase)}g)`}の {value}%
          </p>
        </div>
      ) : (
        <>
          <div className="meal-ratio__presets" role="group" aria-label="食べた量">
            {PRESETS.map((p) => (
              <button
                key={p}
                type="button"
                className={value === p ? "meal-ratio__preset meal-ratio__preset--on" : "meal-ratio__preset"}
                aria-pressed={value === p}
                onClick={() => {
                  setPercentDraft(null);
                  onChange(p);
                }}
              >
                {p}%
              </button>
            ))}
          </div>
          <div className="meal-ratio__custom">
            <label className="meal-ratio__gram">
              <input
                type="number"
                inputMode="decimal"
                min={RATIO_MIN}
                max={RATIO_MAX}
                step="any"
                value={percentDraft ?? String(value)}
                aria-label="食べた量(%)を数字で入れる"
                onFocus={(e) => e.target.select()}
                onChange={(e) => {
                  setPercentDraft(e.target.value);
                  const n = Number(e.target.value);
                  // 範囲の中の数なら、すぐ反映する(0.1% 単位)。範囲の外や空のあいだは、前の値のまま
                  if (e.target.value.trim() !== "" && Number.isFinite(n) && n >= RATIO_MIN && n <= RATIO_MAX) onChange(Math.round(n * 10) / 10);
                }}
                onBlur={() => setPercentDraft(null)}
              />
              <span>%</span>
            </label>
            <input
              type="range"
              className="meal-ratio__slider"
              min={RATIO_MIN}
              max={Math.max(SLIDER_MAX, value)}
              step={1}
              value={value}
              aria-label="食べた量(%)"
              onChange={(e) => {
                setPercentDraft(null);
                onChange(clamp(Number(e.target.value)));
              }}
            />
            <div className="meal-ratio__steps">
              {STEPS.map((s) => (
                <button
                  key={s}
                  type="button"
                  className="button--secondary button--small"
                  onClick={() => {
                    setPercentDraft(null);
                    onChange(clamp(value + s));
                  }}
                >
                  {s > 0 ? `+${s}` : s}
                </button>
              ))}
            </div>
          </div>
        </>
      )}
      <p className="meal-ratio__result">
        <strong>{kcal(shown.kcal)} kcal</strong>
        <span>
          {currentGrams !== null && unit === "%" ? `${gramText(currentGrams)}g ・ ` : ""}P {grams(shown.protein)}g ・ F {grams(shown.fat)}g ・ C {grams(shown.carbs)}g
        </span>
      </p>
    </div>
  );
}
