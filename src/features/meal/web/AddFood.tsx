/**
 * 食品を探して記録する画面(/<機能ID>/add/?person=&date=&slot=&tab=)。
 * レシピ・メニューグループの画面では、材料を選ぶ部品としても使う(picker を渡す。選んだ食品と量を返し、記録はしない)。
 * バーコード(13-14): 検索の横のボタンでカメラを開き、読めたら自前の食品から探す。(下の 2026-12-10 の変更で、読んだものは一覧に出す。材料を選ぶ部品では、1件ならそのまま選ぶ)。
 * 家族の食品に無ければ、サーバーが Open Food Facts も探す。見つかれば「値を確かめて登録」で、値を直してから食品として登録する。
 * それでも無ければ、そのあと選んだ食品(検索・手入力・Kalori)にバーコードを結びつける(次からはすぐ出る)。
 * 2026-12-10(ユーザー指定): 読めても閉じずに続けて読み、読んだものを一覧にして、その場の「＋」で記録する。
 * 見つからなかったものは「登録して(日付)の(区分)に記録」で、登録と記録を1回で済ませる(材料を選ぶ部品では、これまでどおり選ぶだけ)。
 * タブ: マイメニュー(家族が作った食品とメニューグループ。13-13)/ 履歴(その人が記録した食品。新しい順・同じ食品は最新の1件)/ 検索(家族の食品と食品成分表。あわせて kalori の外食・コンビニの商品も毎回自動で探して下に並べる)。
 * カロミルに合わせて(ユーザー指定 2026-12-09): タブの並びは マイメニュー・履歴・検索 で、初めは「履歴」。探す欄は3つのタブで共通で、
 * マイメニュー・履歴では、その中を名前で絞る(マイメニューは 2026-12-11 から。タブを切り替えても入れた語は残る)。
 * 一覧の右の「＋」を押すと、その量(履歴は前回の量、ほかは基準量)ですぐ記録し、この画面に残る(続けて記録できる)。
 * 記録する人は、上の「記録する人」で選ぶ(家族を選ぶと、＋1回で全員の分を記録する)。行そのものを押すと、量を決める画面を開く。
 * /add/ に date が無ければ今日(ウィジェットのボタンから開くとき)。
 * 2026-12-13(ユーザー指定): 記録する人は、前回記録したときの人を覚えておき、次に開いたときもその人を選んでおく(この端末に覚える。
 * 覚えが無ければ、開いていた人だけ)。量を決める画面・メニューグループの画面で記録したあとも、日の画面には戻らず、
 * この画面(マイメニュー・履歴・検索)に戻る(続けて記録できる。閉じるときは左上の ×)。
 * 人ごとに変えた量は、その1品だけに使い、次の品では全員同じ量(100%)に戻す。量を決める画面の「記録する」は画面の下に付けておく。
 * kalori の結果は保存しない。記録したときだけ記録として保存する(サーバーが kalori から読み直す。規約 第4条の2)。
 * 自分(ログインしている人)が記録したことのある kalori の商品は、自前の検索にも「記録したことあり」の印を付けて出す
 * (規約 第4条の2第2項の「本人が同じ商品を再び記録するための候補」。13-12)。同じ商品は kalori の段には重ねて出さない。
 * kalori の結果を出すときは、出典(Kalori)と各商品のページへのリンク、推定値の印を付ける。
 */
import { useEffect, useRef, useState } from "react";
import { featureSettingsPath } from "../../../core/shared/feature";
import { Link, navigate, useBackLink, type FeatureScreenProps } from "../../../core/web/feature-api";
import { isSlotId, scale, SLOTS, sumPortions } from "../shared/nutrition";
import { isKaloriQuery } from "../shared/search";
import { KALORI_SOURCE, MEXT_SOURCE } from "../shared/sources";
import type {
  BarcodeResult,
  DayState,
  RecordResult,
  Food,
  HistoryItem,
  KaloriItem,
  KaloriSearchResult,
  MenuGroup,
  Nutrients,
  OffLookup,
  OffProduct,
  Person,
  SlotId,
} from "../shared/types";
import { dayHref } from "./DayView";
import { FoodForm } from "./FoodForm";
import { FoodRow, AddButton, type AddState } from "./FoodRow";
import { MyMenuTab } from "./MyMenu";
import { RoughRecord } from "./RoughRecord";
import { baseText, errorText, grams, kcal, KIND_LABELS, loadCache, queryId, queryParam, saveCache, shortDate, slotForNow, todayJst } from "./format";
import { BarcodeScanner, barcodeMode, usePhotoBarcode } from "./BarcodeScanner";
import { OffConfirm } from "./OffConfirm";
import { initialChoice, PeoplePicker, portionsOf, startChoice, type PeopleChoice } from "./PeoplePicker";
import { amountText, RatioPicker } from "./RatioPicker";
import { isEstimate, OffSourceLine, PROVENANCE_LABELS, SourceNote } from "./SourceNote";

type Picked = { type: "food"; food: Food } | { type: "kalori"; item: KaloriItem };
/** rough はざっくり記録(2026-12-23)。探す欄は出さない */
type Tab = "search" | "history" | "my" | "rough";
type SearchTab = Exclude<Tab, "rough">;

const SEARCH_PLACEHOLDERS: Record<SearchTab, string> = {
  my: "マイメニューから探す",
  history: "履歴から探す(例: ごはん)",
  search: "食品名で探す(例: ごはん、サラダチキン)",
};
const SEARCH_LABELS: Record<SearchTab, string> = { my: "マイメニューから探す", history: "履歴から探す", search: "食品名で探す" };

/** 読んだバーコード1つ(探している間は foods が null) */
interface Scan {
  code: string;
  foods: Food[] | null;
  off: OffLookup | null;
  error: string | null;
}

/** 材料を選ぶ部品として使うとき(レシピ・メニューグループの画面) */
export interface FoodPickerOptions {
  title: string;
  /** 履歴のタブに使う人(無ければ履歴を出さない) */
  personId: number | null;
  onPick(food: Food, ratio: number): void;
  onCancel(): void;
}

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

function KaloriRow({ item, onPick, onAdd, addState }: { item: KaloriItem; onPick(): void; onAdd?(): void; addState?: AddState }) {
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
      {onAdd && <AddButton name={item.name} state={addState} onAdd={onAdd} />}
    </li>
  );
}

/** 記録したことを知らせる帯の表示時間 */
const TOAST_MS = 2500;

/** 何品かを並べる画面の出典(画面に1か所。食品成分表と kalori) */
export function PortionSources({ items }: { items: readonly Pick<Food, "kind">[] }) {
  const hasMext = items.some((f) => f.kind === "mext");
  const hasKalori = items.some((f) => f.kind === "kalori");
  const hasOff = items.some((f) => f.kind === "off");
  if (!hasMext && !hasKalori && !hasOff) return null;
  return (
    <div className="meal-sources">
      {hasMext && (
        <p>
          食品成分表の値の出典:{" "}
          <a href={MEXT_SOURCE.url} target="_blank" rel="noopener noreferrer">
            {MEXT_SOURCE.title}
          </a>
          {MEXT_SOURCE.note}
        </p>
      )}
      {hasKalori && (
        <p>
          外食・コンビニの商品の出典:{" "}
          <a href={KALORI_SOURCE.url} target="_blank" rel="noopener noreferrer">
            {KALORI_SOURCE.title}
          </a>
        </p>
      )}
      {hasOff && <OffSourceLine prefix="バーコードで登録した商品の値の出典" />}
    </div>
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

/** 前回記録した人(この端末に覚える。2026-12-13 ユーザー指定) */
const LAST_PEOPLE_KEY = "meal.lastPeople";

function lastPeople(): number[] {
  const saved = loadCache<unknown>(LAST_PEOPLE_KEY);
  return Array.isArray(saved) ? saved.filter((id): id is number => Number.isInteger(id) && id > 0) : [];
}

/** 初めに選んでおく人: 開いていた人と、前回いっしょに記録した人(PeoplePicker の startChoice) */
function firstChoice(personId: number | null): PeopleChoice {
  return startChoice(lastPeople(), personId);
}

export function AddFood({
  apiFetch,
  featureId,
  onAdded,
  picker,
}: Pick<FeatureScreenProps, "apiFetch"> & { featureId: string; onAdded?(state: DayState): void; picker?: FoodPickerOptions }) {
  const personId = picker ? picker.personId : queryId("person");
  // 日付が無ければ今日(ウィジェットのボタンから開いたとき。2026-12-13)
  const date = picker ? "" : (queryParam("date") ?? todayJst());
  const slotParam = queryParam("slot");
  const [slot, setSlot] = useState<SlotId>(isSlotId(slotParam) ? slotParam : slotForNow());
  const [tab, setTab] = useState<Tab>(() => {
    const asked = queryParam("tab");
    if (!picker && asked === "my") return "my";
    if (asked === "search") return "search";
    if (!picker && asked === "rough") return "rough";
    // 初めは履歴(カロミルと同じ)。履歴の無い開き方(材料を選ぶ部品で人がいない)は検索
    return personId ? "history" : "search";
  });
  const [group, setGroup] = useState<{ group: MenuGroup; checked: boolean[] } | null>(null);
  const [historyTab, setHistoryTab] = useState("all");
  const [history, setHistory] = useState<HistoryItem[] | null>(null);
  const [q, setQ] = useState("");
  const [foods, setFoods] = useState<{ query: string; foods: Food[] } | null>(null);
  const [kalori, setKalori] = useState<KaloriState | null>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [ratio, setRatio] = useState(100);
  const [manual, setManual] = useState(false);
  const [scanning, setScanning] = useState(false);
  // 写真から読めなかったとき、読み取りの画面で出す知らせ
  const [scanFailure, setScanFailure] = useState<string | null>(null);
  // 読んだバーコードの一覧(続けて読める。2026-12-10)。新しいものが上。探している間は foods が null。
  // 家族の食品に無ければ、Open Food Facts の結果(off)
  const [scans, setScans] = useState<Scan[]>([]);
  const scansRef = useRef(scans);
  scansRef.current = scans;
  // 「探して結びつける」を選んだバーコード(このあと選んだ食品に結びつける)
  const [linking, setLinking] = useState<string | null>(null);
  // 見つからなかったバーコードの食品を登録する画面(off があれば、Open Food Facts の値を確かめて登録)
  const [registering, setRegistering] = useState<{ code: string; off: OffProduct | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // 家族の分をまとめて記録する(13-15)。初めは、開いていた人と、前回いっしょに記録した人(2026-12-13・12-15)
  const [people, setPeople] = useState<Person[]>([]);
  const [choice, setChoice] = useState<PeopleChoice>(() => (picker ? initialChoice(null) : firstChoice(personId)));
  // 「＋」ですぐ記録したもの(行ごとの回数)と、記録中の行、知らせる帯
  // 記録したもの(行ごと。1回の記録で作った記録の ID の並びを、記録した順に)。もう一度押すと、最後の1回を取り消す(2026-12-19)
  const [added, setAdded] = useState<ReadonlyMap<string, readonly (readonly number[])[]>>(new Map());
  const [adding, setAdding] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);
  // この画面を開いている間だけ、kalori の結果を覚えておく(同じ語で何度も呼ばないように。規約で認められた一時的な保持)
  const kaloriCache = useRef(new Map<string, KaloriState>());

  useEffect(() => {
    if (picker) return;
    let cancelled = false;
    void (async () => {
      try {
        const response = await apiFetch("/people");
        if (cancelled) return;
        const list = (await response.json()) as Person[];
        setPeople(list);
        // 覚えていた人が、もういない(消した)ときは外す。だれも残らなければ、開いていた人だけ
        setChoice((current) => {
          const kept = new Map([...current].filter(([id]) => list.some((p) => p.id === id)));
          return kept.size > 0 || list.length < 2 ? kept : initialChoice(personId);
        });
      } catch {
        // 人の一覧が読めなくても、開いていた人の分は記録できる
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [apiFetch, picker, personId]);

  // 入力が止まってから、自前の食品を探す(検索のタブのときだけ。履歴のタブでは履歴の中を絞る)
  useEffect(() => {
    const query = q.trim();
    if (!query || tab !== "search") {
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
  }, [apiFetch, q, tab]);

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
    if (tab !== "search" || !isKaloriQuery(query) || kalori?.query === query) return;
    const timer = window.setTimeout(() => void searchKalori(query), KALORI_DELAY_MS);
    return () => window.clearTimeout(timer);
    // searchKalori は毎回作り直すので、依存に入れない(入力かタブが変わったときだけ動く)
  }, [q, tab]);

  // 履歴(探す欄に入れた語で、履歴の中を絞る。入力が止まってから読む)
  const historyQuery = tab === "history" ? q.trim() : "";
  useEffect(() => {
    if (tab !== "history" || !personId) return;
    let cancelled = false;
    const slots = HISTORY_TABS.find((t) => t.id === historyTab)?.slots ?? [];
    const params = new URLSearchParams({ person: String(personId) });
    if (slots.length) params.set("slots", slots.join(","));
    if (historyQuery) params.set("q", historyQuery);
    const timer = window.setTimeout(
      async () => {
        try {
          const response = await apiFetch(`/history?${params}`);
          const result = (await response.json()) as { items: HistoryItem[] };
          if (!cancelled) {
            setHistory(result.items);
            setError(null);
          }
        } catch (e) {
          if (!cancelled) setError(errorText(e));
        }
      },
      historyQuery ? 300 : 0,
    );
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [apiFetch, historyTab, personId, tab, historyQuery]);

  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  // 戻る先は、開いていた日の画面の、いま選んでいる食事区分のところ(2026-12-13)
  const back = picker || !personId || !date ? "" : dayHref(featureId, date, personId, slot);
  // 左上の戻るボタンは、開いていた日の画面へ(部品として置かれたときは、外側の画面に任せる)
  useBackLink(back ? { href: back } : null);
  // 写真で読む方を選んでいる端末では、「バーコード」のボタンで、すぐ端末のカメラを開く(ブラウザのカメラの許可が要らない)
  const lookupRef = useRef<(code: string) => Promise<void>>(async () => {});
  const photoBarcode = usePhotoBarcode(
    (code) => {
      setTab("search");
      void lookupRef.current(code);
    },
    (message) => {
      setTab("search");
      setScanFailure(message);
      setScanning(true);
    },
  );

  if (!picker && (!personId || !date)) return <p className="message message--error">開き方が正しくありません。</p>;
  const slotName = SLOTS.find((s) => s.id === slot)?.label ?? "";
  // レシピ・グループの画面から戻る先(この画面の、マイメニューのタブ)
  const myHref = () => {
    const params = new URLSearchParams(window.location.search);
    params.set("tab", "my");
    params.set("slot", slot);
    return `${window.location.pathname}?${params}`;
  };

  // まだ食品に結びついていないバーコード(このあと選んだ食品に結びつける)
  const pendingBarcode = linking;

  const showToast = (text: string) => {
    setToast(text);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), TOAST_MS);
  };
  /** 記録したあと: その行に、作った記録を覚える(✓ を出し、もう一度押すと取り消せるように) */
  const markAdded = (key: string, created: readonly number[] | undefined) =>
    setAdded((current) => new Map(current).set(key, [...(current.get(key) ?? []), created ?? []]));
  /** 記録したあと: 記録した人を覚える(次に開いたときも、この人を選んでおく) */
  const rememberPeople = (ids: readonly number[]) => {
    if (ids.length > 0) saveCache(LAST_PEOPLE_KEY, ids);
  };
  /** 知らせる帯に出す、記録した人(2人以上のとき) */
  const whoText = (ids: readonly number[]) =>
    ids.length > 1 ? `(${people.filter((p) => ids.includes(p.id)).map((p) => (p.isSelf ? "自分" : p.name)).join("・")})` : "";
  const updateScan = (code: string, change: Partial<Scan>) => setScans((current) => current.map((s) => (s.code === code ? { ...s, ...change } : s)));

  /** バーコードの食品を探して、一覧に足す。読み取りの画面は閉じない(続けて読める) */
  const lookupBarcode = async (code: string, again = false) => {
    setScanFailure(null);
    setError(null);
    if (picker) setScanning(false);
    if (!again) {
      if (scansRef.current.some((s) => s.code === code)) {
        showToast(`バーコード ${code} は、もう読んでいます`);
        return;
      }
      setScans((current) => [{ code, foods: null, off: null, error: null }, ...current]);
    }
    try {
      const response = await apiFetch(`/barcode/${code}`);
      const result = (await response.json()) as BarcodeResult;
      // 材料を選ぶ部品では、1つに決まればすぐ選ぶ(これまでどおり)
      if (picker && result.foods.length === 1) {
        setScans((current) => current.filter((s) => s.code !== code));
        pick({ type: "food", food: result.foods[0]! });
        return;
      }
      updateScan(code, { foods: result.foods, off: result.off, error: null });
    } catch (e) {
      updateScan(code, { error: errorText(e) });
    }
  };

  /** 選んだ食品にバーコードを結びつけたあと: 一覧のその行を読み直す */
  const linked = () => {
    if (!linking) return;
    const code = linking;
    setLinking(null);
    void lookupBarcode(code, true);
  };

  // 続けて読む(写真で読む方なら、すぐ端末のカメラを開く)
  const openScanner = () => {
    setScanFailure(null);
    if (barcodeMode() === "photo") photoBarcode.open();
    else {
      setTab("search");
      setScanning(true);
    }
  };

  lookupRef.current = lookupBarcode;

  const add = async () => {
    if (!picked) return;
    setBusy(true);
    if (picker) {
      // 材料として返す。kalori の商品は、記録と同じく kalori から読み直して食品にしてから返す
      try {
        let food: Food;
        if (picked.type === "food") {
          food = picked.food;
          if (pendingBarcode) await apiFetch("/barcodes", { method: "POST", body: JSON.stringify({ barcode: pendingBarcode, foodId: food.id }) });
        } else {
          const response = await apiFetch("/foods/kalori", {
            method: "POST",
            body: JSON.stringify({ kaloriId: picked.item.id, barcode: pendingBarcode }),
          });
          food = (await response.json()) as Food;
        }
        picker.onPick(food, ratio);
      } catch (e) {
        setError(errorText(e));
        setBusy(false);
      }
      return;
    }
    try {
      const target = picked.type === "food" ? { foodId: picked.food.id } : { kaloriId: picked.item.id };
      const portions = portionsOf(choice, people, ratio);
      // 記録のあとに開く日の画面: 開いていた人を選んでいればその人、外していれば選んだ最初の人
      const view = portions.some((p) => p.personId === personId) || portions.length === 0 ? personId : portions[0]!.personId;
      const response = await apiFetch("/entries", {
        method: "POST",
        body: JSON.stringify({ personId: view, date, slot, ratio, ...target, barcode: pendingBarcode, ...(portions.length > 0 ? { people: portions } : {}) }),
      });
      const next = (await response.json()) as RecordResult;
      if (pendingBarcode) linked();
      // 記録したら、この画面(マイメニュー・履歴・検索)に戻る(続けて記録できる。2026-12-13 ユーザー指定)
      // 開いていた人の日の画面の覚えを新しくする(ほかの人の分だけなら、覚えは変えない)
      if (view === personId) onAdded?.(next);
      const ids = portions.map((p) => p.personId);
      rememberPeople(ids);
      const key = picked.type === "food" ? `f${picked.food.id}` : `k${picked.item.id}`;
      markAdded(key, next.created);
      showToast(`${picked.type === "food" ? picked.food.name : picked.item.name}を${slotName}に記録しました${whoText(ids)}`);
      // 人ごとに変えた量は、この1品だけ。次の品は、選んだ人はそのままで、量は全員同じ(100%)から(2026-12-13 ユーザー指定)
      setChoice((current) => new Map([...current.keys()].map((id) => [id, null])));
      setPicked(null);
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

  // 「＋」で記録する人(画面の人の並びの順)。家族がいなければ、開いていた人だけ(空の並び)
  const quickPeople = people.length > 1 ? people.filter((p) => choice.has(p.id)) : [];
  const noOneChosen = people.length > 1 && quickPeople.length === 0;
  const addState = (key: string): AddState => ({
    busy: adding === key,
    count: added.get(key)?.length ?? 0,
    // 取り消し(記録済みの行)は、だれも選んでいなくても押せる
    disabled: (noOneChosen && !added.get(key)?.length) || (adding !== null && adding !== key),
  });

  /**
   * 記録済みの行の ✓ をもう一度押したとき: その行で最後に記録した1回分を取り消す(間違えて2回押したときに、2回記録されないように。
   * 2026-12-19 ユーザー指定)。何回か記録していれば、押すたびに1回分ずつ戻る。
   */
  const undoLast = async (key: string, name: string) => {
    const batches = added.get(key) ?? [];
    const last = batches[batches.length - 1];
    if (!last) return;
    setAdding(key);
    setError(null);
    try {
      if (last.length > 0) {
        const response = await apiFetch("/entries/delete", { method: "POST", body: JSON.stringify({ ids: last }) });
        const next = (await response.json()) as DayState;
        // 返るのは、消した最初の記録の人の1日。家族の分もまとめて記録していて、開いていた人と違えば、開いていた人の1日を読み直す
        if (next.personId === personId) onAdded?.(next);
        else if (personId && onAdded) onAdded((await (await apiFetch(`/day?date=${date}&person=${personId}`)).json()) as DayState);
      }
      setAdded((current) => {
        const rest = (current.get(key) ?? []).slice(0, -1);
        const map = new Map(current);
        if (rest.length > 0) map.set(key, rest);
        else map.delete(key);
        return map;
      });
      showToast(`${name}の記録を取り消しました`);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setAdding(null);
    }
  };

  /** 「＋」: この量ですぐ記録して、この画面に残る */
  const quickAdd = async (key: string, target: { foodId: number } | { kaloriId: number }, name: string, rowRatio: number, link: string | null = pendingBarcode) => {
    if (added.get(key)?.length) return undoLast(key, name);
    if (!personId || noOneChosen) return;
    setAdding(key);
    setError(null);
    try {
      const ids = quickPeople.map((p) => p.id);
      const view = ids.length === 0 || ids.includes(personId) ? personId : ids[0]!;
      const response = await apiFetch("/entries", {
        method: "POST",
        body: JSON.stringify({
          personId: view,
          date,
          slot,
          ratio: rowRatio,
          ...target,
          barcode: link,
          ...(ids.length > 0 ? { people: ids.map((id) => ({ personId: id, ratio: rowRatio })) } : {}),
        }),
      });
      const next = (await response.json()) as RecordResult;
      // 開いていた人の日の画面の覚えを新しくする(ほかの人の分だけなら、覚えは変えない)
      if (view === personId) onAdded?.(next);
      if (link) linked();
      rememberPeople(ids);
      markAdded(key, next.created);
      showToast(`${name}を${slotName}に記録しました${whoText(ids)}`);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setAdding(null);
    }
  };
  const canQuickAdd = !picker && !!personId;

  /**
   * ざっくり記録(2026-12-23): 目安の値の食品を作って(同じものなら同じ食品)、選んでいる人に 100% で記録する。
   * 記録した食品は履歴に出るので、次からは履歴の「＋」で同じものを記録でき、✓ をもう一度押すと取り消せる
   */
  const recordRough = async (name: string, nutrients: Nutrients): Promise<boolean> => {
    if (!personId || noOneChosen) return false;
    setError(null);
    try {
      const food = (await (await apiFetch("/foods/rough", { method: "POST", body: JSON.stringify({ name, ...nutrients }) })).json()) as Food;
      const portions = portionsOf(choice, people, 100);
      const view = portions.some((p) => p.personId === personId) || portions.length === 0 ? personId : portions[0]!.personId;
      const response = await apiFetch("/entries", {
        method: "POST",
        body: JSON.stringify({ personId: view, date, slot, ratio: 100, foodId: food.id, ...(portions.length > 0 ? { people: portions } : {}) }),
      });
      const next = (await response.json()) as RecordResult;
      if (view === personId) onAdded?.(next);
      const ids = portions.map((p) => p.personId);
      rememberPeople(ids);
      markAdded(`f${food.id}`, next.created);
      showToast(`${name}を${slotName}に記録しました${whoText(ids)}`);
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    }
  };

  /** メニューグループの「＋」: 中身を全部、それぞれの量ですぐ記録して、この画面に残る */
  const quickAddGroup = async (g: MenuGroup) => {
    const key = `g${g.id}`;
    if (added.get(key)?.length) return undoLast(key, g.name);
    if (!personId || noOneChosen || g.items.length === 0) return;
    setAdding(key);
    setError(null);
    try {
      const ids = quickPeople.map((p) => p.id);
      const view = ids.length === 0 || ids.includes(personId) ? personId : ids[0]!;
      const response = await apiFetch("/entries/batch", {
        method: "POST",
        body: JSON.stringify({
          personId: view,
          date,
          slot,
          items: g.items.map((i) => ({ foodId: i.food.id, ratio: i.ratio })),
          ...(ids.length > 0 ? { personIds: ids } : {}),
        }),
      });
      const next = (await response.json()) as RecordResult;
      if (view === personId) onAdded?.(next);
      rememberPeople(ids);
      markAdded(key, next.created);
      showToast(`${g.name}(${g.items.length}品)を${slotName}に記録しました${whoText(ids)}`);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setAdding(null);
    }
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
          <h2>{picker ? picker.title : `${slotName}に記録`}</h2>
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
          <h3 className="meal-label">{picker ? "量" : "食べた量"}</h3>
          <RatioPicker
            value={ratio}
            base={base}
            baseGrams={picked.type === "food" ? picked.food.baseGrams : null}
            baseLabel={picked.type === "food" ? picked.food.baseLabel : "1食"}
            onChange={setRatio}
          />
          {!picker && (
            <>
              <h3 className="meal-label">食事区分</h3>
              <select value={slot} onChange={(e) => setSlot(e.target.value as SlotId)} aria-label="食事区分">
                {SLOTS.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
              <PeoplePicker
                people={people}
                choice={choice}
                onChange={setChoice}
                amount={{
                  ratio,
                  base,
                  baseGrams: picked.type === "food" ? picked.food.baseGrams : null,
                  baseLabel: picked.type === "food" ? picked.food.baseLabel : "1食",
                }}
              />
            </>
          )}
        </section>
        {pendingBarcode && <p className="note meal-barcode-note">バーコード {pendingBarcode} を、この食品に結びつけます(次からはバーコードですぐ出ます)。</p>}
        {error && <p className="message message--error">{error}</p>}
        <div className="meal-actions meal-actions--sticky">
          <button type="button" disabled={busy || (!picker && people.length > 1 && choice.size === 0)} onClick={() => void add()}>
            {picker ? "追加する" : `${shortDate(date)}の${slotName}に記録する${choice.size > 1 ? `(${choice.size}人)` : ""}`}
          </button>
        </div>
      </div>
    );
  }

  // 見つからなかったバーコードの食品を登録する。日の画面から開いたときは、登録と同時にその日の食事に記録する(2026-12-10)
  const recordLabel = `${shortDate(date)}の${slotName}に記録${quickPeople.length > 1 ? `(${quickPeople.length}人)` : ""}`;
  const registered = async (code: string, food: Food) => {
    setRegistering(null);
    if (picker) {
      pick({ type: "food", food });
      return;
    }
    updateScan(code, { foods: [food], off: null, error: null });
    // バーコードは登録のときにサーバーが結びつけたので、ここでは送らない
    await quickAdd(`f${food.id}`, { foodId: food.id }, food.name, 100, null);
  };

  // 読んだバーコードの一覧(読み取りの画面の下と、検索のタブに出す)
  const scanPanel =
    scans.length > 0 ? (
      <div className="panel meal-barcode" aria-label="読んだバーコード">
        <h3 className="meal-label">読んだバーコード({scans.length})</h3>
        <ul className="meal-foods">
          {scans.map((scan) =>
            scan.error ? (
              <li key={scan.code} className="meal-scan">
                <p className="message message--error">
                  {scan.code}: {scan.error}
                </p>
              </li>
            ) : scan.foods === null ? (
              <li key={scan.code} className="meal-scan">
                <p className="note">バーコード {scan.code} を探しています…</p>
              </li>
            ) : scan.foods.length > 0 ? (
              scan.foods.map((f) => (
                <FoodRow
                  key={`${scan.code}-${f.id}`}
                  food={f}
                  note={scan.foods!.length > 1 ? `${scan.code} の候補` : undefined}
                  onPick={() => pick({ type: "food", food: f })}
                  onAdd={canQuickAdd ? () => void quickAdd(`f${f.id}`, { foodId: f.id }, f.name, 100) : undefined}
                  addState={addState(`f${f.id}`)}
                />
              ))
            ) : (
              <li key={scan.code} className="meal-scan">
                <p className="note">
                  {scan.off?.status === "found"
                    ? `${scan.code}: Open Food Facts に「${scan.off.product.name ?? "名前の無い商品"}」がありました(まだ家族の食品には登録されていません)`
                    : `${scan.code}: ${scan.off?.status === "not_found" ? "家族の食品にも Open Food Facts にも見つかりませんでした" : "まだ登録されていません"}`}
                </p>
                {scan.off?.status === "error" && <p className="message message--error">{scan.off.error}</p>}
                <div className="meal-scan__actions">
                  {scan.off?.status === "found" && (
                    <button type="button" onClick={() => scan.off?.status === "found" && (setScanning(false), setRegistering({ code: scan.code, off: scan.off.product }))}>
                      値を確かめて登録
                    </button>
                  )}
                  <button
                    type="button"
                    className={scan.off?.status === "found" ? "button--secondary" : undefined}
                    onClick={() => {
                      setScanning(false);
                      setRegistering({ code: scan.code, off: null });
                    }}
                  >
                    手入力で登録
                  </button>
                  <button
                    type="button"
                    className="button--secondary"
                    onClick={() => {
                      setScanning(false);
                      setTab("search");
                      setLinking(scan.code);
                    }}
                  >
                    探して選ぶ
                  </button>
                </div>
              </li>
            ),
          )}
        </ul>
        <div className="meal-scan__foot">
          {!scanning && (
            <button type="button" className="button--secondary" disabled={photoBarcode.reading} onClick={openScanner}>
              {photoBarcode.reading ? "読んでいます…" : "続けて読む"}
            </button>
          )}
          {!picker && back && (
            <button type="button" className="button--secondary" onClick={() => navigate(back)}>
              {shortDate(date)}の画面に戻る
            </button>
          )}
          <button
            type="button"
            className="meal-link-button"
            onClick={() => {
              setScans([]);
              setLinking(null);
            }}
          >
            一覧を消す
          </button>
        </div>
      </div>
    ) : null;

  const toastLine = toast && (
    <p className="meal-toast" role="status">
      {toast}
    </p>
  );

  if (scanning) {
    return (
      <div className="meal-screen">
        <BarcodeScanner
          onCode={(code) => void lookupBarcode(code)}
          onCancel={() => {
            setScanning(false);
            setScanFailure(null);
          }}
          initialMessage={scanFailure ?? undefined}
          continuous={!picker}
        >
          {scanPanel}
        </BarcodeScanner>
        {toastLine}
      </div>
    );
  }

  if (registering) {
    const { code, off } = registering;
    const label = picker ? undefined : `登録して${recordLabel}`;
    return (
      <div className="meal-screen">
        {off ? (
          <OffConfirm apiFetch={apiFetch} product={off} saveLabel={label} onCancel={() => setRegistering(null)} onSaved={(food) => registered(code, food)} />
        ) : (
          <FoodForm apiFetch={apiFetch} barcode={code} saveLabel={label} onCancel={() => setRegistering(null)} onSaved={(food) => registered(code, food)} />
        )}
        {error && <p className="message message--error">{error}</p>}
      </div>
    );
  }

  // メニューグループ: 中身を選んで、まとめて記録する(1品ずつの記録になる。量はあとで1品ずつ直せる)
  if (group && personId) {
    const items = group.group.items;
    const chosen = items.filter((_, i) => group.checked[i]);
    const total = sumPortions(chosen);
    const recordGroup = async () => {
      setBusy(true);
      try {
        const personIds = portionsOf(choice, people, 100).map((p) => p.personId);
        const view = personIds.includes(personId) || personIds.length === 0 ? personId : personIds[0]!;
        const response = await apiFetch("/entries/batch", {
          method: "POST",
          body: JSON.stringify({
            personId: view,
            date,
            slot,
            items: chosen.map((i) => ({ foodId: i.food.id, ratio: i.ratio })),
            ...(personIds.length > 0 ? { personIds } : {}),
          }),
        });
        const next = (await response.json()) as RecordResult;
        // 記録したら、マイメニューに戻る(続けて記録できる。2026-12-13 ユーザー指定)
        if (view === personId) onAdded?.(next);
        rememberPeople(personIds);
        const key = `g${group.group.id}`;
        markAdded(key, next.created);
        showToast(`${group.group.name}(${chosen.length}品)を${slotName}に記録しました${whoText(personIds)}`);
        setGroup(null);
      } catch (e) {
        setError(errorText(e));
      } finally {
        setBusy(false);
      }
    };
    return (
      <div className="meal-screen">
        <div className="meal-sheet-head">
          <button type="button" className="meal-close" aria-label="マイメニューに戻る" onClick={() => setGroup(null)}>
            ‹
          </button>
          <h2>{group.group.name}</h2>
        </div>
        <section className="panel">
          <p className="note">記録する品を選んでください。量は、記録したあとで1品ずつ直せます。</p>
          <ul className="meal-checks">
            {items.map((item, i) => (
              <li key={`${item.food.id}-${i}`}>
                <label className="meal-check">
                  <input
                    type="checkbox"
                    checked={group.checked[i] ?? false}
                    onChange={(e) => setGroup({ ...group, checked: group.checked.map((c, j) => (j === i ? e.target.checked : c)) })}
                  />
                  <span className="meal-check__main">
                    <span className="meal-check__name">
                      {item.food.name}
                      {isEstimate(item.food.provenance) && <span className="meal-estimate">AI推定</span>}
                    </span>
                    <span className="meal-check__sub">
                      {amountText(item.ratio, item.food.baseLabel, item.food.baseGrams)} ・ {kcal(scale(item.food, item.ratio).kcal)} kcal
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <p className="meal-ratio__result">
            <strong>{kcal(total.kcal)} kcal</strong>
            <span>
              P {grams(total.protein)}g ・ F {grams(total.fat)}g ・ C {grams(total.carbs)}g
            </span>
          </p>
          <h3 className="meal-label">食事区分</h3>
          <select value={slot} onChange={(e) => setSlot(e.target.value as SlotId)} aria-label="食事区分">
            {SLOTS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
          <PeoplePicker people={people} choice={choice} onChange={setChoice} />
          <PortionSources items={items.map((i) => i.food)} />
        </section>
        {error && <p className="message message--error">{error}</p>}
        <div className="meal-actions meal-actions--sticky">
          <button type="button" disabled={busy || chosen.length === 0 || (people.length > 1 && choice.size === 0)} onClick={() => void recordGroup()}>
            {shortDate(date)}の{slotName}に{chosen.length}品を記録する{choice.size > 1 ? `(${choice.size}人)` : ""}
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
        <button type="button" className="meal-close" aria-label="閉じる" onClick={() => (picker ? picker.onCancel() : navigate(back))}>
          {picker ? "‹" : "×"}
        </button>
        {picker ? (
          <h2>{picker.title}</h2>
        ) : (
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
        )}
      </div>
      {!picker && <PeoplePicker people={people} choice={choice} onChange={setChoice} />}
      <nav className="meal-segment" aria-label="探し方">
        {(
          [
            ["my", "マイメニュー"],
            ["history", "履歴"],
            ["search", "検索"],
            ["rough", "ざっくり"],
          ] as const
        )
          .filter(([id]) => (id !== "history" || personId) && (id !== "rough" || (!picker && personId)))
          .map(([id, label]) => (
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

      {/* 探す欄は3つのタブで共通。タブを切り替えても、入れた語は残る(2026-12-11 ユーザー指定) */}
      {tab !== "rough" && !(tab === "search" && manual) && (
        <div className="meal-search-row">
          <input
            type="search"
            className="meal-search"
            placeholder={SEARCH_PLACEHOLDERS[tab]}
            value={q}
            enterKeyHint="search"
            aria-label={SEARCH_LABELS[tab]}
            onChange={(e) => setQ(e.target.value)}
          />
          <button
            type="button"
            className="button--secondary meal-search-row__scan"
            disabled={photoBarcode.reading}
            // 写真のときは、画面を変えずにカメラを開く(入力欄が作り直されると、撮った写真を受け取れないため)
            onClick={openScanner}
          >
            {photoBarcode.reading ? "読んでいます…" : "バーコード"}
          </button>
          {photoBarcode.element}
        </div>
      )}

      {tab === "rough" && (
        <RoughRecord
          recordLabel={`${shortDate(date)}の${slotName}に記録する${quickPeople.length > 1 ? `(${quickPeople.length}人)` : ""}`}
          disabled={noOneChosen}
          onRecord={recordRough}
        />
      )}

      {tab === "my" && (
        <MyMenuTab
          apiFetch={apiFetch}
          featureId={featureId}
          backHref={picker ? "" : myHref()}
          editable={!picker}
          onPickFood={(food) => pick({ type: "food", food })}
          onPickGroup={picker ? undefined : (g) => setGroup({ group: g, checked: g.items.map(() => true) })}
          query={q}
          onAddFood={canQuickAdd ? (f) => void quickAdd(`f${f.id}`, { foodId: f.id }, f.name, 100) : undefined}
          onAddGroup={canQuickAdd ? (g) => void quickAddGroup(g) : undefined}
          addState={addState}
        />
      )}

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
          {history && history.length === 0 && (
            <p className="note">{historyQuery ? `履歴に「${historyQuery}」はありません。「検索」のタブで探せます。` : "まだ記録がありません。"}</p>
          )}
          {history && history.length > 0 && (
            <ul className="meal-foods">
              {history.map((h) => (
                <FoodRow
                  key={h.food.id}
                  food={h.food}
                  note={h.date ? `前回 ${shortDate(h.date)}` : "マイメニュー"}
                  ratio={h.ratio}
                  onPick={() => pick({ type: "food", food: h.food }, h.ratio)}
                  onAdd={canQuickAdd ? () => void quickAdd(`f${h.food.id}`, { foodId: h.food.id }, h.food.name, h.ratio) : undefined}
                  addState={addState(`f${h.food.id}`)}
                />
              ))}
            </ul>
          )}
          {history?.some((h) => h.food.kind === "off") && (
            <div className="meal-sources">
              <OffSourceLine prefix="バーコードで登録した商品の値の出典" />
            </div>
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
          {scanPanel}
          {linking && (
            <div className="panel meal-barcode" role="status">
              <p className="note">
                バーコード {linking} を、このあと選ぶ食品に結びつけます(次からはバーコードですぐ出ます)。食品名で探すか「手入力で登録」してください。
              </p>
              <button type="button" className="meal-link-button" onClick={() => setLinking(null)}>
                結びつけるのをやめる
              </button>
            </div>
          )}
          {error && <p className="message message--error">{error}</p>}
          {foods && foods.query === query && foods.foods.length > 0 && (
            <ul className="meal-foods">
              {foods.foods.map((f) => (
                <FoodRow
                  key={f.id}
                  food={f}
                  recorded={f.kind === "kalori"}
                  onPick={() => pick({ type: "food", food: f })}
                  onAdd={canQuickAdd ? () => void quickAdd(`f${f.id}`, { foodId: f.id }, f.name, 100) : undefined}
                  addState={addState(`f${f.id}`)}
                />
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
                    <KaloriRow
                      key={item.id}
                      item={item}
                      onPick={() => pick({ type: "kalori", item })}
                      onAdd={canQuickAdd ? () => void quickAdd(`k${item.id}`, { kaloriId: item.id }, item.name, 100) : undefined}
                      addState={addState(`k${item.id}`)}
                    />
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
          {foods && foods.query === query && foods.foods.some((f) => f.kind === "off") && (
            <div className="meal-sources">
              <OffSourceLine prefix="バーコードで登録した商品の値の出典" />
            </div>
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
          barcode={pendingBarcode}
          // バーコードを結びつけるときは、登録と同時に記録する
          saveLabel={pendingBarcode && !picker ? `登録して${recordLabel}` : undefined}
          onCancel={() => setManual(false)}
          onSaved={async (food) => {
            setManual(false);
            if (pendingBarcode && !picker) {
              setLinking(null);
              await registered(pendingBarcode, food);
            } else pick({ type: "food", food });
          }}
        />
      )}
      {toastLine}
    </div>
  );
}
