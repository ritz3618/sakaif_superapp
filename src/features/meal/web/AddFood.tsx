/**
 * 食品を探して記録する画面(/<機能ID>/add/?person=&date=&slot=)。
 * タブ: 検索(家族の食品と食品成分表。あわせて kalori の外食・コンビニの商品も毎回自動で探して下に並べる)/ 履歴(その人が記録した食品。新しい順・同じ食品は最新の1件)。
 * kalori の結果は保存しない。記録したときだけ記録として保存する(サーバーが kalori から読み直す。規約 第4条の2)。
 * 自分(ログインしている人)が記録したことのある kalori の商品は、自前の検索にも「記録したことあり」の印を付けて出す
 * (規約 第4条の2第2項の「本人が同じ商品を再び記録するための候補」。13-12)。同じ商品は kalori の段には重ねて出さない。
 * kalori の結果を出すときは、出典(Kalori)と各商品のページへのリンク、推定値の印を付ける。
 */
import { useEffect, useRef, useState } from "react";
import { featureSettingsPath } from "../../../core/shared/feature";
import { Link, navigate, type FeatureScreenProps } from "../../../core/web/feature-api";
import { isSlotId, SLOTS } from "../shared/nutrition";
import { isKaloriQuery } from "../shared/search";
import { KALORI_SOURCE, MEXT_SOURCE } from "../shared/sources";
import type { DayState, Food, HistoryItem, KaloriItem, KaloriSearchResult, Nutrients, SlotId } from "../shared/types";
import { dayHref } from "./DayView";
import { FoodForm } from "./FoodForm";
import { baseText, errorText, grams, kcal, KIND_LABELS, queryId, queryParam, shortDate, slotForNow } from "./format";
import { RatioPicker } from "./RatioPicker";
import { isEstimate, PROVENANCE_LABELS, SourceNote } from "./SourceNote";

type Picked = { type: "food"; food: Food } | { type: "kalori"; item: KaloriItem };
type Tab = "search" | "history";

/** 履歴のタブ(間食は3つの区分をまとめる) */
const HISTORY_TABS: { id: string; label: string; slots: SlotId[] }[] = [
  { id: "all", label: "すべて", slots: [] },
  { id: "breakfast", label: "朝食", slots: ["breakfast"] },
  { id: "lunch", label: "昼食", slots: ["lunch"] },
  { id: "dinner", label: "夕食", slots: ["dinner"] },
  { id: "snack", label: "間食", slots: ["am_snack", "pm_snack", "snack"] },
];

/** kalori の検索を自動で呼ぶまでの待ち(入力が止まってから。打っている途中で kalori の回数を使わないように) */
const KALORI_DELAY_MS = 700;

function kaloriNutrients(item: KaloriItem): Nutrients {
  return { kcal: item.kcal ?? 0, protein: item.protein ?? 0, fat: item.fat ?? 0, carbs: item.carbs ?? 0 };
}

function FoodRow({ food, note, recorded, onPick }: { food: Food; note?: string; recorded?: boolean; onPick(): void }) {
  return (
    <li>
      <button type="button" className="meal-food" onClick={onPick}>
        <span className="meal-food__main">
          <span className="meal-food__name">
            {food.name}
            {food.brand && <span className="meal-food__brand">{food.brand}</span>}
            {recorded && <span className="meal-recorded">記録したことあり</span>}
            {isEstimate(food.provenance) && <span className="meal-estimate">AI推定</span>}
          </span>
          <span className="meal-food__sub">
            {baseText(food)} ・ P {grams(food.protein)} F {grams(food.fat)} C {grams(food.carbs)}
            {note && ` ・ ${note}`}
          </span>
        </span>
        <span className="meal-food__kcal">{kcal(food.kcal)} kcal</span>
      </button>
    </li>
  );
}

function KaloriRow({ item, onPick }: { item: KaloriItem; onPick(): void }) {
  const unknown = item.kcal === null || item.protein === null || item.fat === null || item.carbs === null;
  const n = kaloriNutrients(item);
  return (
    <li className="meal-kalori-row">
      <button type="button" className="meal-food" onClick={onPick}>
        <span className="meal-food__main">
          <span className="meal-food__name">
            {item.name}
            {item.shop && <span className="meal-food__brand">{item.shop}</span>}
            {isEstimate(item.provenance) && <span className="meal-estimate">{item.provenance === "mixed" ? "一部推定" : "AI推定"}</span>}
          </span>
          <span className="meal-food__sub">
            1食 ・ P {grams(n.protein)} F {grams(n.fat)} C {grams(n.carbs)}
            {unknown && " ・ 一部の値が不明"}
          </span>
        </span>
        <span className="meal-food__kcal">{item.kcal === null ? "—" : kcal(item.kcal)} kcal</span>
      </button>
      <a className="meal-kalori-row__link" href={item.url} target="_blank" rel="noopener noreferrer" aria-label={`${item.name}の Kalori のページ`}>
        Kalori
      </a>
    </li>
  );
}

interface KaloriState {
  query: string;
  status: "loading" | "done" | "error" | "unconfigured";
  items: KaloriItem[];
  nextOffset: number | null;
  release: string | null;
  error: string | null;
}

export function AddFood({ apiFetch, featureId, onAdded }: Pick<FeatureScreenProps, "apiFetch"> & { featureId: string; onAdded(state: DayState): void }) {
  const personId = queryId("person");
  const date = queryParam("date") ?? "";
  const slotParam = queryParam("slot");
  const [slot, setSlot] = useState<SlotId>(isSlotId(slotParam) ? slotParam : slotForNow());
  const [tab, setTab] = useState<Tab>("search");
  const [historyTab, setHistoryTab] = useState("all");
  const [history, setHistory] = useState<HistoryItem[] | null>(null);
  const [q, setQ] = useState("");
  const [foods, setFoods] = useState<{ query: string; foods: Food[] } | null>(null);
  const [kalori, setKalori] = useState<KaloriState | null>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [ratio, setRatio] = useState(100);
  const [manual, setManual] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // この画面を開いている間だけ、kalori の結果を覚えておく(同じ語で何度も呼ばないように。規約で認められた一時的な保持)
  const kaloriCache = useRef(new Map<string, KaloriState>());

  // 入力が止まってから、自前の食品を探す
  useEffect(() => {
    const query = q.trim();
    if (!query) {
      setFoods(null);
      setKalori(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const response = await apiFetch(`/foods/search?q=${encodeURIComponent(query)}`);
        const result = (await response.json()) as { foods: Food[] };
        if (!cancelled) {
          setFoods({ query, foods: result.foods });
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

  const searchKalori = async (query: string, more = false) => {
    const cached = kaloriCache.current.get(query);
    if (!more && cached) {
      setKalori(cached);
      return;
    }
    const previous = more ? kalori : null;
    setKalori({
      query,
      status: "loading",
      items: previous?.items ?? [],
      nextOffset: previous?.nextOffset ?? null,
      release: previous?.release ?? null,
      error: null,
    });
    const params = new URLSearchParams({ q: query });
    if (previous?.nextOffset) params.set("offset", String(previous.nextOffset));
    if (previous?.release) params.set("release", previous.release);
    try {
      const response = await apiFetch(`/kalori/search?${params}`);
      const result = (await response.json()) as KaloriSearchResult;
      const next: KaloriState = result.configured
        ? {
            query,
            status: "done",
            items: [...(previous?.items ?? []), ...result.items],
            nextOffset: result.nextOffset,
            release: result.release,
            error: null,
          }
        : { query, status: "unconfigured", items: [], nextOffset: null, release: null, error: null };
      kaloriCache.current.set(query, next);
      setKalori((current) => (current?.query === query ? next : current));
    } catch (e) {
      setKalori((current) =>
        current?.query === query ? { ...current, status: "error", error: errorText(e) } : current,
      );
    }
  };

  // 入力が止まったら、自前の検索とあわせて kalori も毎回自動で探す(同じ語は画面を開いている間の覚えから出す)
  useEffect(() => {
    const query = q.trim();
    if (!isKaloriQuery(query) || kalori?.query === query) return;
    const timer = window.setTimeout(() => void searchKalori(query), KALORI_DELAY_MS);
    return () => window.clearTimeout(timer);
    // searchKalori は毎回作り直すので、依存に入れない(入力が変わったときだけ動く)
  }, [q]);

  // 履歴
  useEffect(() => {
    if (tab !== "history" || !personId) return;
    let cancelled = false;
    setHistory(null);
    const slots = HISTORY_TABS.find((t) => t.id === historyTab)?.slots ?? [];
    void (async () => {
      try {
        const response = await apiFetch(`/history?person=${personId}${slots.length ? `&slots=${slots.join(",")}` : ""}`);
        const result = (await response.json()) as { items: HistoryItem[] };
        if (!cancelled) setHistory(result.items);
      } catch (e) {
        if (!cancelled) setError(errorText(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [apiFetch, historyTab, personId, tab]);

  if (!personId || !date) return <p className="message message--error">開き方が正しくありません。</p>;
  const back = dayHref(featureId, date, personId);
  const slotName = SLOTS.find((s) => s.id === slot)?.label ?? "";

  const add = async () => {
    if (!picked) return;
    setBusy(true);
    try {
      const target = picked.type === "food" ? { foodId: picked.food.id } : { kaloriId: picked.item.id };
      const response = await apiFetch("/entries", {
        method: "POST",
        body: JSON.stringify({ personId, date, slot, ratio, ...target }),
      });
      onAdded((await response.json()) as DayState);
      navigate(back);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const pick = (next: Picked, initialRatio = 100) => {
    setRatio(initialRatio);
    setError(null);
    setPicked(next);
  };

  if (picked) {
    const base = picked.type === "food" ? picked.food : kaloriNutrients(picked.item);
    const title = picked.type === "food" ? picked.food.name : picked.item.name;
    const brand = picked.type === "food" ? picked.food.brand : picked.item.shop;
    return (
      <div className="meal-screen">
        <div className="meal-sheet-head">
          <button type="button" className="meal-close" aria-label="検索に戻る" onClick={() => setPicked(null)}>
            ‹
          </button>
          <h2>{slotName}に記録</h2>
        </div>
        <section className="panel meal-menu">
          {brand && <p className="meal-menu__brand">{brand}</p>}
          <h3 className="meal-menu__name">{title}</h3>
          <p className="meal-menu__base">
            {picked.type === "food" ? baseText(picked.food) : "1食"} あたり ・ 出典:{" "}
            {picked.type === "food" ? KIND_LABELS[picked.food.kind] : "Kalori"}
          </p>
          {picked.type === "food" ? (
            <SourceNote food={picked.food} />
          ) : (
            <p className="meal-source">
              出典:{" "}
              <a href={picked.item.url} target="_blank" rel="noopener noreferrer">
                Kalori(商品ページ)
              </a>
              {picked.item.provenance && (
                <span className={isEstimate(picked.item.provenance) ? "meal-source__badge meal-source__badge--estimate" : "meal-source__badge"}>
                  {PROVENANCE_LABELS[picked.item.provenance]}
                </span>
              )}
            </p>
          )}
        </section>
        <section className="panel">
          <h3 className="meal-label">食べた量</h3>
          <RatioPicker value={ratio} base={base} onChange={setRatio} />
          <h3 className="meal-label">食事区分</h3>
          <select value={slot} onChange={(e) => setSlot(e.target.value as SlotId)} aria-label="食事区分">
            {SLOTS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </section>
        {error && <p className="message message--error">{error}</p>}
        <div className="meal-actions">
          <button type="button" disabled={busy} onClick={() => void add()}>
            {shortDate(date)}の{slotName}に記録する
          </button>
        </div>
      </div>
    );
  }

  const query = q.trim();
  // 自前の検索に出した「記録したことあり」の商品は、kalori の段には重ねて出さない
  const shownKalori = new Set(foods?.query === query ? foods.foods.filter((f) => f.kind === "kalori").map((f) => f.sourceRef) : []);
  const kaloriItems = kalori ? kalori.items.filter((item) => !shownKalori.has(String(item.id))) : [];

  return (
    <div className="meal-screen">
      <div className="meal-sheet-head">
        <button type="button" className="meal-close" aria-label="閉じる" onClick={() => navigate(back)}>
          ×
        </button>
        <h2>
          {shortDate(date)} ・
          <select className="meal-sheet-head__slot" value={slot} aria-label="食事区分" onChange={(e) => setSlot(e.target.value as SlotId)}>
            {SLOTS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
          に記録
        </h2>
      </div>
      <nav className="meal-segment" aria-label="探し方">
        {(
          [
            ["search", "検索"],
            ["history", "履歴"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={tab === id ? "meal-segment__item meal-segment__item--on" : "meal-segment__item"}
            aria-pressed={tab === id}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </nav>

      {tab === "history" && (
        <>
          <nav className="meal-subtabs" aria-label="履歴の区分">
            {HISTORY_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                className={historyTab === t.id ? "meal-subtab meal-subtab--on" : "meal-subtab"}
                aria-pressed={historyTab === t.id}
                onClick={() => setHistoryTab(t.id)}
              >
                {t.label}
              </button>
            ))}
          </nav>
          {error && <p className="message message--error">{error}</p>}
          {!history && !error && <p className="note">読み込み中…</p>}
          {history && history.length === 0 && <p className="note">まだ記録がありません。</p>}
          {history && history.length > 0 && (
            <ul className="meal-foods">
              {history.map((h) => (
                <FoodRow
                  key={h.food.id}
                  food={h.food}
                  note={`前回 ${shortDate(h.date)} ${h.ratio}%`}
                  onPick={() => pick({ type: "food", food: h.food }, h.ratio)}
                />
              ))}
            </ul>
          )}
          {history?.some((h) => h.food.kind === "kalori") && (
            <p className="meal-sources">
              「Kalori」の食品の出典:{" "}
              <a href={KALORI_SOURCE.url} target="_blank" rel="noopener noreferrer">
                Kalori
              </a>
            </p>
          )}
        </>
      )}

      {tab === "search" && !manual && (
        <>
          <input
            type="text"
            className="meal-search"
            placeholder="食品名で探す(例: ごはん、サラダチキン)"
            value={q}
            enterKeyHint="search"
            autoFocus
            onChange={(e) => setQ(e.target.value)}
          />
          {error && <p className="message message--error">{error}</p>}
          {foods && foods.query === query && foods.foods.length > 0 && (
            <ul className="meal-foods">
              {foods.foods.map((f) => (
                <FoodRow key={f.id} food={f} recorded={f.kind === "kalori"} onPick={() => pick({ type: "food", food: f })} />
              ))}
            </ul>
          )}
          {foods && foods.query === query && foods.foods.length === 0 && <p className="note">家族の食品と食品成分表には見つかりませんでした。</p>}

          {kalori && kalori.query === query && (
            <section className="meal-kalori" aria-label="Kalori の検索結果">
              <h3 className="meal-label">
                外食・コンビニ ・ 出典:{" "}
                <a href={KALORI_SOURCE.url} target="_blank" rel="noopener noreferrer">
                  Kalori
                </a>
              </h3>
              {kalori.status === "unconfigured" && (
                <p className="note">
                  外食・コンビニの商品は、設定画面で Kalori の API キーを登録すると探せます。{" "}
                  <Link href={featureSettingsPath(featureId)}>設定を開く</Link>
                </p>
              )}
              {kalori.status === "error" && <p className="message message--error">{kalori.error}</p>}
              {kaloriItems.length > 0 && (
                <ul className="meal-foods">
                  {kaloriItems.map((item) => (
                    <KaloriRow key={item.id} item={item} onPick={() => pick({ type: "kalori", item })} />
                  ))}
                </ul>
              )}
              {kalori.status === "done" && kaloriItems.length === 0 && (
                <p className="note">{kalori.items.length > 0 ? "上の「記録したことあり」のほかには見つかりませんでした。" : "Kalori にも見つかりませんでした。"}</p>
              )}
              {kalori.status === "loading" && <p className="note">Kalori で探しています…</p>}
              {kalori.status === "done" && kalori.nextOffset !== null && (
                <div className="buttons">
                  <button type="button" className="button--secondary" onClick={() => void searchKalori(query, true)}>
                    もっと見る
                  </button>
                </div>
              )}
            </section>
          )}

          <div className="buttons">
            <button type="button" className="button--secondary" onClick={() => setManual(true)}>
              手入力で登録
            </button>
          </div>
          {foods && foods.query === query && foods.foods.some((f) => f.kind === "kalori") && !(kalori && kalori.query === query) && (
            <p className="meal-sources">
              「記録したことあり」の商品の出典:{" "}
              <a href={KALORI_SOURCE.url} target="_blank" rel="noopener noreferrer">
                Kalori
              </a>
            </p>
          )}
          {foods && foods.foods.some((f) => f.kind === "mext") && (
            <p className="meal-sources">
              食品成分表の値の出典:{" "}
              <a href={MEXT_SOURCE.url} target="_blank" rel="noopener noreferrer">
                {MEXT_SOURCE.title}
              </a>
              {MEXT_SOURCE.note}
            </p>
          )}
        </>
      )}
      {tab === "search" && manual && (
        <FoodForm
          apiFetch={apiFetch}
          initialName={query}
          onCancel={() => setManual(false)}
          onSaved={(food) => {
            setManual(false);
            pick({ type: "food", food });
          }}
        />
      )}
    </div>
  );
}
