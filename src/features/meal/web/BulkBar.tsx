/**
 * 1日の画面の「まとめて操作」の下の帯(13-3・13-13)。選んだ記録を、
 * - 家族にコピー: 選んだ人に、量もそのまま写す(日付は同じ日が初期値。変えられる)。細かい修正はコピー先で行う。
 * - 食べた人を変更: 選んだ記録を、ほかの1人の記録に移す(間違えて記録したとき。2026-12-18 ユーザー要望)。
 * - 食事区分を変更: 朝食に記録したものを昼食に、など(2026-12-26 ユーザー要望)。
 * - メニューグループに保存: 選んだ品と量で、メニューグループを作る(マイメニューのタブから、まとめて記録できる)。
 * - 削除: まとめて消す。
 */
import { useState } from "react";
import type { FeatureScreenProps } from "../../../core/web/feature-api";
import { PORTIONS_MAX, SLOTS, slotLabel } from "../shared/nutrition";
import type { DayState, Entry, SlotId } from "../shared/types";
import { errorText, shortDate } from "./format";

type Panel = "copy" | "move" | "slot" | "group" | null;

export function BulkBar({
  apiFetch,
  state,
  entries,
  onDone,
}: Pick<FeatureScreenProps, "apiFetch"> & {
  state: DayState;
  entries: Entry[];
  /** 終わったら、知らせる文と(変わったなら)新しい1日の状態 */
  onDone(message: string, next?: DayState): void;
}) {
  const others = state.people.filter((p) => p.id !== state.personId);
  const [panel, setPanel] = useState<Panel>(null);
  const [targets, setTargets] = useState<Set<number>>(() => new Set(others.length === 1 ? [others[0]!.id] : []));
  const [date, setDate] = useState(state.date);
  const [name, setName] = useState("");
  // 移す先(1人)。家族が2人なら、もう1人を選んでおく
  const [moveTo, setMoveTo] = useState<number | null>(() => (others.length === 1 ? others[0]!.id : null));
  // 変える先の食事区分(選んだ記録がみな同じ区分なら、それ以外から選ぶ)
  const [slotTo, setSlotTo] = useState<SlotId | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const count = entries.length;

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };

  const copy = () =>
    run(async () => {
      const personIds = [...targets];
      await apiFetch("/entries/copy", {
        method: "POST",
        body: JSON.stringify({ entryIds: entries.map((e) => e.id), personIds, date: date === state.date ? null : date }),
      });
      const names = state.people.filter((p) => targets.has(p.id)).map((p) => (p.isSelf ? "自分" : p.name));
      onDone(`${count}件を${names.join("・")}の${shortDate(date)}にコピーしました。`);
    });

  const move = () =>
    run(async () => {
      const response = await apiFetch("/entries/move", {
        method: "POST",
        body: JSON.stringify({ entryIds: entries.map((e) => e.id), personId: moveTo }),
      });
      const result = (await response.json()) as { moved: number; day: DayState };
      const who = state.people.find((p) => p.id === moveTo);
      onDone(`${result.moved}件を${who?.isSelf ? "自分" : (who?.name ?? "")}の記録に移しました。`, result.day);
    });

  const changeSlot = () =>
    run(async () => {
      const response = await apiFetch("/entries/slot", {
        method: "POST",
        body: JSON.stringify({ entryIds: entries.map((e) => e.id), slot: slotTo }),
      });
      const result = (await response.json()) as { changed: number; day: DayState };
      onDone(`${result.changed}件を${slotLabel(slotTo!)}に変更しました。`, result.day);
    });
  // 選んだ記録が、みなその区分なら、変える先には選べない
  const sameSlot = (slot: SlotId) => entries.length > 0 && entries.every((e) => e.slot === slot);

  const saveGroup = () =>
    run(async () => {
      await apiFetch("/groups", {
        method: "POST",
        body: JSON.stringify({ name, items: entries.map((e) => ({ foodId: e.foodId, ratio: e.ratio })) }),
      });
      onDone(`メニューグループ「${name.trim()}」を作りました。食品を記録する画面の「マイメニュー」から、まとめて記録できます。`);
    });

  const remove = () => {
    if (!window.confirm(`選んだ${count}件の記録を削除しますか?`)) return;
    void run(async () => {
      const response = await apiFetch("/entries/delete", { method: "POST", body: JSON.stringify({ ids: entries.map((e) => e.id) }) });
      onDone(`${count}件の記録を削除しました。`, (await response.json()) as DayState);
    });
  };

  return (
    <div className="meal-bulkbar" role="region" aria-label="まとめて操作">
      {panel === "copy" && (
        <div className="meal-bulkbar__panel">
          <h3 className="meal-label">家族にコピー</h3>
          {others.length === 0 ? (
            <p className="note">コピー先の人がいません(設定画面で追加できます)。</p>
          ) : (
            <ul className="meal-checks">
              {others.map((p) => (
                <li key={p.id}>
                  <label className="meal-check">
                    <input
                      type="checkbox"
                      checked={targets.has(p.id)}
                      onChange={(e) => {
                        const next = new Set(targets);
                        if (e.target.checked) next.add(p.id);
                        else next.delete(p.id);
                        setTargets(next);
                      }}
                    />
                    <span className="meal-check__name">{p.name}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          <label className="meal-field">
            <span>コピー先の日付(食事区分・量・時刻はそのまま)</span>
            <input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
          </label>
          <div className="buttons">
            <button type="button" disabled={busy || count === 0 || targets.size === 0} onClick={() => void copy()}>
              {count}件をコピーする
            </button>
            <button type="button" className="button--secondary" onClick={() => setPanel(null)}>
              戻る
            </button>
          </div>
        </div>
      )}
      {panel === "move" && (
        <div className="meal-bulkbar__panel">
          <h3 className="meal-label">食べた人を変更</h3>
          {others.length === 0 ? (
            <p className="note">移す先の人がいません(設定画面で追加できます)。</p>
          ) : (
            <div className="meal-who__chips" role="radiogroup" aria-label="移す先の人">
              {others.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  role="radio"
                  aria-checked={moveTo === p.id}
                  className={moveTo === p.id ? "meal-who__chip meal-who__chip--on" : "meal-who__chip"}
                  onClick={() => setMoveTo(p.id)}
                >
                  {p.isSelf ? "自分" : p.name}
                </button>
              ))}
            </div>
          )}
          <p className="note">日付・食事区分・量・時刻はそのままで、選んだ人の記録になります(この人の記録からは消えます)。</p>
          <div className="buttons">
            <button type="button" disabled={busy || count === 0 || moveTo === null} onClick={() => void move()}>
              {count}件を移す
            </button>
            <button type="button" className="button--secondary" onClick={() => setPanel(null)}>
              戻る
            </button>
          </div>
        </div>
      )}
      {panel === "slot" && (
        <div className="meal-bulkbar__panel">
          <h3 className="meal-label">食事区分を変更</h3>
          <div className="meal-who__chips" role="radiogroup" aria-label="変える先の食事区分">
            {SLOTS.map((s) => (
              <button
                key={s.id}
                type="button"
                role="radio"
                aria-checked={slotTo === s.id}
                disabled={sameSlot(s.id)}
                className={slotTo === s.id ? "meal-who__chip meal-who__chip--on" : "meal-who__chip"}
                onClick={() => setSlotTo(s.id)}
              >
                {s.label}
              </button>
            ))}
          </div>
          <p className="note">日付・食べた人・量・時刻はそのままで、食事区分だけ変わります。</p>
          <div className="buttons">
            <button type="button" disabled={busy || count === 0 || slotTo === null || sameSlot(slotTo)} onClick={() => void changeSlot()}>
              {count}件を{slotTo ? slotLabel(slotTo) : "…"}に変更
            </button>
            <button type="button" className="button--secondary" onClick={() => setPanel(null)}>
              戻る
            </button>
          </div>
        </div>
      )}
      {panel === "group" && (
        <div className="meal-bulkbar__panel">
          <h3 className="meal-label">メニューグループに保存</h3>
          <label className="meal-field">
            <span>名前</span>
            <input type="text" value={name} maxLength={60} placeholder="例: トレーニング後" onChange={(e) => setName(e.target.value)} />
          </label>
          {count > PORTIONS_MAX && <p className="note">メニューグループに入れられるのは{PORTIONS_MAX}品までです。</p>}
          <div className="buttons">
            <button type="button" disabled={busy || count === 0 || count > PORTIONS_MAX || !name.trim()} onClick={() => void saveGroup()}>
              {count}品で作る
            </button>
            <button type="button" className="button--secondary" onClick={() => setPanel(null)}>
              戻る
            </button>
          </div>
        </div>
      )}
      {error && <p className="message message--error">{error}</p>}
      <div className="meal-bulkbar__row">
        <span className="meal-bulkbar__count">{count}件を選択中</span>
        <button type="button" className="button--small" disabled={count === 0 || busy} aria-pressed={panel === "copy"} onClick={() => setPanel("copy")}>
          家族にコピー
        </button>
        <button type="button" className="button--small button--secondary" disabled={count === 0 || busy} aria-pressed={panel === "move"} onClick={() => setPanel("move")}>
          人を変更
        </button>
        <button type="button" className="button--small button--secondary" disabled={count === 0 || busy} aria-pressed={panel === "slot"} onClick={() => setPanel("slot")}>
          区分を変更
        </button>
        <button type="button" className="button--small button--secondary" disabled={count === 0 || busy} aria-pressed={panel === "group"} onClick={() => setPanel("group")}>
          グループに保存
        </button>
        <button type="button" className="button--small button--secondary meal-danger" disabled={count === 0 || busy} onClick={remove}>
          削除
        </button>
      </div>
    </div>
  );
}
