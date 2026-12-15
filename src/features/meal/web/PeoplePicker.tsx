/**
 * 記録する人を選ぶ部品(家族の分をまとめて記録する。13-15)。
 * 初めは、開いていた画面の人だけを選んでおく(ふだんは本人。ユーザー決定は「自分」)。
 * 量は、初めは全員同じ(上で選んだ量)。人ごとに「量を変える」で直せる(ユーザー決定 2026-12-05)。
 * メニューグループのまとめての記録では、量の欄は出さない(全員同じ量。あとで1品ずつ直せる)。
 */
import { useState } from "react";
import { scale } from "../shared/nutrition";
import type { Nutrients, Person } from "../shared/types";
import { kcal } from "./format";
import { amountText, RatioPicker } from "./RatioPicker";

/** 選んだ人ごとの量。null は「上で選んだ量と同じ」 */
export type PeopleChoice = ReadonlyMap<number, number | null>;

export function initialChoice(personId: number | null): PeopleChoice {
  return new Map(personId === null ? [] : [[personId, null]]);
}

/**
 * 記録の画面を開いたときに選んでおく人: 開いていた人(その人の画面から記録するので、必ず入れる)と、
 * 前回いっしょに記録した人(2026-12-15 ユーザー指定。以前は前回の人だけで、開いていた人が入らないことがあった)。
 */
export function startChoice(saved: readonly number[], personId: number | null): PeopleChoice {
  const ids = new Set(saved);
  if (personId !== null) ids.add(personId);
  return new Map([...ids].map((id) => [id, null]));
}

/** 記録する人と量の並び(画面の人の並びの順) */
export function portionsOf(choice: PeopleChoice, people: readonly Person[], ratio: number): { personId: number; ratio: number }[] {
  return people.filter((p) => choice.has(p.id)).map((p) => ({ personId: p.id, ratio: choice.get(p.id) ?? ratio }));
}

export function PeoplePicker({
  people,
  choice,
  onChange,
  amount,
}: {
  people: readonly Person[];
  choice: PeopleChoice;
  onChange(next: PeopleChoice): void;
  /** 人ごとの量を出すとき(1品を記録するとき)だけ渡す */
  amount?: { ratio: number; base: Nutrients; baseGrams: number | null; baseLabel: string };
}) {
  const [editing, setEditing] = useState<number | null>(null);
  if (people.length < 2) return null;
  const toggle = (id: number) => {
    const next = new Map(choice);
    if (next.has(id)) next.delete(id);
    else next.set(id, null);
    if (editing === id) setEditing(null);
    onChange(next);
  };
  const setRatio = (id: number, ratio: number | null) => onChange(new Map(choice).set(id, ratio));
  const chosen = people.filter((p) => choice.has(p.id));

  return (
    <div className="meal-who">
      <h3 className="meal-label">記録する人</h3>
      <div className="meal-who__chips" role="group" aria-label="記録する人">
        {people.map((p) => (
          <button
            key={p.id}
            type="button"
            className={choice.has(p.id) ? "meal-who__chip meal-who__chip--on" : "meal-who__chip"}
            aria-pressed={choice.has(p.id)}
            onClick={() => toggle(p.id)}
          >
            {choice.has(p.id) ? "✓ " : ""}
            {p.name}
          </button>
        ))}
      </div>
      {chosen.length === 0 && <p className="meal-who__warn">記録する人を1人以上選んでください。</p>}
      {amount && chosen.length > 1 && (
        <ul className="meal-who__amounts">
          {chosen.map((p) => {
            const own = choice.get(p.id) ?? null;
            const ratio = own ?? amount.ratio;
            return (
              <li key={p.id} className="meal-who__row">
                <div className="meal-who__line">
                  <span className="meal-who__name">{p.name}</span>
                  <span className="meal-who__amount">
                    {amountText(ratio, amount.baseLabel, amount.baseGrams)} ・ {kcal(scale(amount.base, ratio).kcal)} kcal
                    {own === null ? "" : "(個別)"}
                  </span>
                  <button
                    type="button"
                    className="button--secondary button--small"
                    aria-expanded={editing === p.id}
                    onClick={() => setEditing(editing === p.id ? null : p.id)}
                  >
                    {editing === p.id ? "閉じる" : "量を変える"}
                  </button>
                </div>
                {editing === p.id && (
                  <div className="meal-who__editor">
                    <RatioPicker
                      value={ratio}
                      base={amount.base}
                      baseGrams={amount.baseGrams}
                      baseLabel={amount.baseLabel}
                      onChange={(next) => setRatio(p.id, next)}
                    />
                    {own !== null && (
                      <button type="button" className="button--secondary button--small" onClick={() => setRatio(p.id, null)}>
                        ほかの人と同じ量に戻す
                      </button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
