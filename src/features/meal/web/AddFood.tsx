/**
 * 食品を探して記録する画面(/<機能ID>/add/?person=&date=&slot=)。
 * 第一段階の手順1では、自前の食品のデータの検索と、手入力での登録だけ。
 * 成分表・kalori の「さらに検索」・履歴・バーコード・マイメニューは、この後の手順で足す(13-10)。
 */
import { useEffect, useState } from "react";
import { navigate, type FeatureScreenProps } from "../../../core/web/feature-api";
import { isSlotId, SLOTS } from "../shared/nutrition";
import type { DayState, Food, SlotId } from "../shared/types";
import { dayHref } from "./DayView";
import { FoodForm } from "./FoodForm";
import { baseText, errorText, grams, kcal, KIND_LABELS, queryId, queryParam, shortDate, slotForNow } from "./format";
import { RatioPicker } from "./RatioPicker";

function FoodRow({ food, onPick }: { food: Food; onPick(): void }) {
  return (
    <li>
      <button type="button" className="meal-food" onClick={onPick}>
        <span className="meal-food__main">
          <span className="meal-food__name">
            {food.name}
            {food.brand && <span className="meal-food__brand">{food.brand}</span>}
          </span>
          <span className="meal-food__sub">
            {baseText(food)} ・ P {grams(food.protein)} F {grams(food.fat)} C {grams(food.carbs)}
          </span>
        </span>
        <span className="meal-food__kcal">{kcal(food.kcal)} kcal</span>
      </button>
    </li>
  );
}

export function AddFood({ apiFetch, featureId, onAdded }: Pick<FeatureScreenProps, "apiFetch"> & { featureId: string; onAdded(state: DayState): void }) {
  const personId = queryId("person");
  const date = queryParam("date") ?? "";
  const slotParam = queryParam("slot");
  const [slot, setSlot] = useState<SlotId>(isSlotId(slotParam) ? slotParam : slotForNow());
  const [q, setQ] = useState("");
  const [foods, setFoods] = useState<Food[] | null>(null);
  const [picked, setPicked] = useState<Food | null>(null);
  const [ratio, setRatio] = useState(100);
  const [manual, setManual] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // 入力が止まってから検索する
  useEffect(() => {
    const query = q.trim();
    if (!query) {
      setFoods(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const response = await apiFetch(`/foods/search?q=${encodeURIComponent(query)}`);
        const result = (await response.json()) as { foods: Food[] };
        if (!cancelled) {
          setFoods(result.foods);
          setError(null);
        }
      } catch (e) {
        if (!cancelled) setError(errorText(e));
      }
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [apiFetch, q]);

  if (!personId || !date) return <p className="message message--error">開き方が正しくありません。</p>;
  const back = dayHref(featureId, date, personId);

  const add = async () => {
    if (!picked) return;
    setBusy(true);
    try {
      const response = await apiFetch("/entries", {
        method: "POST",
        body: JSON.stringify({ personId, date, slot, foodId: picked.id, ratio }),
      });
      onAdded((await response.json()) as DayState);
      navigate(back);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (picked) {
    return (
      <div className="meal-screen">
        <button type="button" className="button--secondary button--small meal-back" onClick={() => setPicked(null)}>
          ‹ 検索に戻る
        </button>
        <section className="panel">
          <h2 className="meal-detail__name">{picked.name}</h2>
          <p className="note">
            {picked.brand && `${picked.brand} ・ `}
            {baseText(picked)} あたり ・ 出典: {KIND_LABELS[picked.kind]}
          </p>
          <h3 className="meal-label">食べた量</h3>
          <RatioPicker value={ratio} base={picked} onChange={setRatio} />
          <h3 className="meal-label">食事区分</h3>
          <select value={slot} onChange={(e) => setSlot(e.target.value as SlotId)} aria-label="食事区分">
            {SLOTS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
          {error && <p className="message message--error">{error}</p>}
          <div className="buttons">
            <button type="button" disabled={busy} onClick={() => void add()}>
              {shortDate(date)}の{SLOTS.find((s) => s.id === slot)?.label}に追加
            </button>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="meal-screen">
      <button type="button" className="button--secondary button--small meal-back" onClick={() => navigate(back)}>
        ‹ もどる
      </button>
      <h2 className="meal-heading">
        {shortDate(date)} ・ {SLOTS.find((s) => s.id === slot)?.label}に追加
      </h2>
      {!manual && (
        <>
          <input
            type="text"
            className="meal-search"
            placeholder="食品名で探す(例: プロテイン)"
            value={q}
            enterKeyHint="search"
            autoFocus
            onChange={(e) => setQ(e.target.value)}
          />
          {error && <p className="message message--error">{error}</p>}
          {foods && foods.length === 0 && <p className="note">見つかりませんでした。下の「手入力で登録」から登録できます。</p>}
          {foods && foods.length > 0 && (
            <ul className="meal-foods">
              {foods.map((f) => (
                <FoodRow
                  key={f.id}
                  food={f}
                  onPick={() => {
                    setRatio(100);
                    setPicked(f);
                  }}
                />
              ))}
            </ul>
          )}
          <div className="buttons">
            <button type="button" className="button--secondary" onClick={() => setManual(true)}>
              手入力で登録
            </button>
          </div>
        </>
      )}
      {manual && (
        <FoodForm
          apiFetch={apiFetch}
          initialName={q.trim()}
          onCancel={() => setManual(false)}
          onSaved={(food) => {
            setManual(false);
            setRatio(100);
            setPicked(food);
          }}
        />
      )}
    </div>
  );
}
