/**
 * ざっくり記録(2026-12-23 ユーザー指定)。記録の画面の「ざっくり」タブ。
 * 外食・旅行・帰省のときなど、何を食べたか細かく覚えていない食事を、どんな食事か・量・中身の傾向・多かったもの・
 * お酒や甘いものから、カロリーと PFC の目安で記録する。目安の出し方は ../shared/rough.ts。
 * 名前と数字は記録の前に直せる(直したあとで選び直すと、数字は目安に戻る)。
 */
import { useState } from "react";
import {
  defaultRoughChoice,
  DRINK,
  DRINKS_MAX,
  estimateRough,
  ROUGH_AMOUNTS,
  ROUGH_RICH_IN,
  ROUGH_SCENES,
  ROUGH_STYLES,
  roughName,
  SWEET,
  type RoughChoice,
  type RoughRichIn,
} from "../shared/rough";
import type { Nutrients } from "../shared/types";
import { kcal as kcalText } from "./format";

type Key = keyof Nutrients;
const FIELDS: readonly { key: Key; label: string; unit: string; max: number }[] = [
  { key: "kcal", label: "カロリー", unit: "kcal", max: 5000 },
  { key: "protein", label: "たんぱく質", unit: "g", max: 500 },
  { key: "fat", label: "脂質", unit: "g", max: 500 },
  { key: "carbs", label: "炭水化物", unit: "g", max: 500 },
];

export function RoughRecord({
  recordLabel,
  disabled,
  onRecord,
}: {
  /** 記録のボタンの文字(例: 12/23(水)の夕食に記録する) */
  recordLabel: string;
  disabled: boolean;
  /** 記録する。できたら true(入れたものを初めに戻す) */
  onRecord(name: string, nutrients: Nutrients): Promise<boolean>;
}) {
  const [choice, setChoice] = useState<RoughChoice>(() => defaultRoughChoice());
  // 直した名前・数字(無ければ目安のまま)
  const [name, setName] = useState<string | null>(null);
  const [edits, setEdits] = useState<Partial<Record<Key, string>>>({});
  const [busy, setBusy] = useState(false);

  const estimate = estimateRough(choice);
  const shownName = name ?? roughName(choice);
  const values: Record<Key, string> = {
    kcal: edits.kcal ?? String(estimate.kcal),
    protein: edits.protein ?? String(estimate.protein),
    fat: edits.fat ?? String(estimate.fat),
    carbs: edits.carbs ?? String(estimate.carbs),
  };
  const parsed = FIELDS.map((f) => {
    const n = Number(values[f.key]);
    return values[f.key].trim() !== "" && Number.isFinite(n) && n >= 0 && n <= f.max ? n : null;
  });
  const valid = parsed.every((n) => n !== null) && shownName.trim() !== "";
  const scene = ROUGH_SCENES.find((s) => s.id === choice.scene) ?? ROUGH_SCENES[0]!;

  // 選び直したら、数字は目安に戻す(名前は、直していなければ選んだものに合わせて変わる)
  const change = (next: Partial<RoughChoice>) => {
    setChoice((current) => ({ ...current, ...next }));
    setEdits({});
  };
  const toggleRich = (id: RoughRichIn) =>
    change({ richIn: choice.richIn.includes(id) ? choice.richIn.filter((r) => r !== id) : [...choice.richIn, id] });

  const record = async () => {
    if (!valid) return;
    setBusy(true);
    const [kcal, protein, fat, carbs] = parsed as number[];
    const ok = await onRecord(shownName.trim(), { kcal: kcal!, protein: protein!, fat: fat!, carbs: carbs! });
    setBusy(false);
    if (ok) {
      setChoice(defaultRoughChoice());
      setName(null);
      setEdits({});
    }
  };

  return (
    <div className="meal-rough">
      <p className="note">細かく覚えていない食事を、カロリーと PFC の目安で記録します。</p>
      <section className="panel">
        <h3 className="meal-label">どんな食事?</h3>
        <div className="meal-rough__chips" role="group" aria-label="どんな食事">
          {ROUGH_SCENES.map((s) => (
            <Chip key={s.id} on={choice.scene === s.id} onClick={() => change({ scene: s.id, drinks: s.drinks ?? (scene.drinks ? 0 : choice.drinks) })}>
              {s.label}
            </Chip>
          ))}
        </div>
        <h3 className="meal-label">どれくらい食べた?</h3>
        <div className="meal-rough__chips" role="group" aria-label="どれくらい食べた">
          {ROUGH_AMOUNTS.map((a) => (
            <Chip key={a.id} on={choice.amount === a.id} onClick={() => change({ amount: a.id })}>
              {a.label}
            </Chip>
          ))}
        </div>
        <h3 className="meal-label">中身は?</h3>
        <div className="meal-rough__chips" role="group" aria-label="中身">
          {ROUGH_STYLES.map((s) => (
            <Chip key={s.id} on={choice.style === s.id} onClick={() => change({ style: s.id })}>
              {s.label}
            </Chip>
          ))}
        </div>
        <h3 className="meal-label">多かったもの(いくつでも)</h3>
        <div className="meal-rough__chips" role="group" aria-label="多かったもの">
          {ROUGH_RICH_IN.map((r) => (
            <Chip key={r.id} on={choice.richIn.includes(r.id)} onClick={() => toggleRich(r.id)}>
              {r.label}
            </Chip>
          ))}
        </div>
        <Counter label="お酒" unit="杯" note={`1杯 = ${DRINK.label}`} value={choice.drinks} onChange={(drinks) => change({ drinks })} />
        <Counter label="甘いもの" unit="つ" note={`1つ = ${SWEET.label}`} value={choice.sweets} onChange={(sweets) => change({ sweets })} />
      </section>

      <section className="panel">
        <h3 className="meal-label">記録する値(直せます)</h3>
        <label className="meal-rough__name">
          名前
          <input type="text" value={shownName} maxLength={60} onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="meal-rough__values">
          {FIELDS.map((f, i) => (
            <label key={f.key} className={parsed[i] === null ? "meal-rough__value meal-rough__value--bad" : "meal-rough__value"}>
              <span>{f.label}</span>
              <span className="meal-rough__input">
                <input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  max={f.max}
                  value={values[f.key]}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => setEdits((current) => ({ ...current, [f.key]: e.target.value }))}
                />
                {f.unit}
              </span>
            </label>
          ))}
        </div>
        {Object.keys(edits).length > 0 && (
          <button type="button" className="button--secondary meal-rough__reset" onClick={() => setEdits({})}>
            目安の {kcalText(estimate.kcal)}kcal に戻す
          </button>
        )}
        <details className="meal-rough__how">
          <summary>目安の出し方</summary>
          <p>
            「{scene.label}」の1食を {scene.parts.map((p) => p.label).join("、")} として、文部科学省「日本食品標準成分表(八訂)増補2023年」の値から合計しています。
          </p>
          <p>
            量は 半分0.5倍〜たくさん1.6倍、ヘルシーは脂質0.7倍・炭水化物0.9倍、こってりは脂質1.4倍・炭水化物1.1倍、多かったものは1.3倍にしています(この倍率は目安で、公的な決まりではありません)。
            増えた・減った PFC の分のカロリーは、1g あたり 4・9・4 kcal で足し引きしています。お酒のカロリーには、PFC に入らないアルコールの分も入ります。
          </p>
        </details>
      </section>

      <div className="meal-actions meal-actions--sticky meal-rough__bar">
        {/* 選ぶたびに、記録する値が見えるように(値の欄は下にあるので) */}
        <p className="meal-rough__summary" aria-live="polite">
          {valid
            ? `目安 ${kcalText(parsed[0]!)}kcal ・ P ${Math.round(parsed[1]!)}g ・ F ${Math.round(parsed[2]!)}g ・ C ${Math.round(parsed[3]!)}g`
            : "名前と数字を確かめてください"}
        </p>
        <button type="button" disabled={disabled || busy || !valid} onClick={() => void record()}>
          {busy ? "記録しています…" : recordLabel}
        </button>
      </div>
    </div>
  );
}

function Chip({ on, onClick, children }: { on: boolean; onClick(): void; children: React.ReactNode }) {
  return (
    <button type="button" className={on ? "meal-ratio__preset meal-ratio__preset--on" : "meal-ratio__preset"} aria-pressed={on} onClick={onClick}>
      {children}
    </button>
  );
}

function Counter({ label, unit, note, value, onChange }: { label: string; unit: string; note: string; value: number; onChange(n: number): void }) {
  return (
    <div className="meal-rough__counter">
      <span className="meal-rough__counter-label">
        {label}
        <small>{note}</small>
      </span>
      <button type="button" className="button--secondary" aria-label={`${label}を減らす`} disabled={value <= 0} onClick={() => onChange(value - 1)}>
        −
      </button>
      <output aria-live="polite">
        {value}
        {unit}
      </output>
      <button type="button" className="button--secondary" aria-label={`${label}を増やす`} disabled={value >= DRINKS_MAX} onClick={() => onChange(value + 1)}>
        ＋
      </button>
    </div>
  );
}
