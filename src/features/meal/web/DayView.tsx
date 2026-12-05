/**
 * 1日の画面(カロミルのメイン画面の使い勝手に合わせる。13-3)。
 * 上から: 人のタブ → 日付(‹ 今日 12/5(土) ›) → 栄養サマリー → PFC バランス → 食事区分ごとの帯と記録。
 * 右下に「食事を記録」のボタン(今の時刻に合う食事区分で開く)。各区分の帯の「記録」は、その区分で開く。
 * kalori と食品成分表のデータを含む日は、画面の下に出典を1か所だけ出す(kalori の規約で、記録の一覧は画面に1か所で足りる)。
 */
import { Link, navigate } from "../../../core/web/feature-api";
import { MEXT_SOURCE, KALORI_SOURCE } from "../shared/sources";
import { entryNutrients, sumEntries } from "../shared/nutrition";
import type { DayState, Entry, SlotId } from "../shared/types";
import { addDays, dayTitle, grams, kcal, slotForNow } from "./format";
import { PfcBalance, Summary } from "./Summary";
import { SlotIcon } from "./SlotIcon";

export function dayHref(featureId: string, date: string, personId: number): string {
  return `/${featureId}/?date=${date}&person=${personId}`;
}

export function addHref(featureId: string, personId: number, date: string, slot: SlotId): string {
  return `/${featureId}/add/?person=${personId}&date=${date}&slot=${slot}`;
}

function PersonTabs({ state, onSelect }: { state: DayState; onSelect(id: number): void }) {
  if (state.people.length < 2) return null;
  return (
    <nav className="meal-tabs" aria-label="記録する人">
      {state.people.map((p) => (
        <button
          key={p.id}
          type="button"
          className={p.id === state.personId ? "meal-tab meal-tab--on" : "meal-tab"}
          aria-current={p.id === state.personId}
          onClick={() => p.id !== state.personId && onSelect(p.id)}
        >
          {p.isSelf ? "自分" : p.name}
        </button>
      ))}
    </nav>
  );
}

function DateBar({ state, onDate }: { state: DayState; onDate(date: string): void }) {
  return (
    <div className="meal-datebar">
      <button type="button" className="meal-datebar__step" aria-label="前の日" onClick={() => onDate(addDays(state.date, -1))}>
        ‹
      </button>
      <label className="meal-datebar__date">
        <span>{dayTitle(state.date, state.today)}</span>
        {/* 日付の文字を押すと、カレンダーが開く(入力欄は透明にして重ねる) */}
        <input
          type="date"
          className="meal-datebar__input"
          value={state.date}
          aria-label="日付を選ぶ"
          onChange={(e) => e.target.value && onDate(e.target.value)}
        />
      </label>
      <button type="button" className="meal-datebar__step" aria-label="次の日" onClick={() => onDate(addDays(state.date, 1))}>
        ›
      </button>
      {state.date !== state.today && (
        <button type="button" className="meal-datebar__today" onClick={() => onDate(state.today)}>
          今日へ
        </button>
      )}
    </div>
  );
}

/** 推定値の印(kalori の規約: 推定値は、推定と分かる表示が要る) */
export function EstimateMark({ entry }: { entry: Pick<Entry, "provenance"> }) {
  if (entry.provenance !== "estimate" && entry.provenance !== "mixed") return null;
  return <span className="meal-estimate">{entry.provenance === "mixed" ? "一部推定" : "AI推定"}</span>;
}

/** 記録の1件。見出し(名前 基準量 (量%))と、カロリー・PFC の4つ */
function EntryCard({ entry, href }: { entry: Entry; href: string }) {
  const n = entryNutrients(entry);
  return (
    <li>
      <Link className="meal-item" href={href}>
        <span className="meal-item__title">
          {entry.name} {entry.baseLabel} ({entry.ratio}%)
          <EstimateMark entry={entry} />
        </span>
        <span className="meal-item__grid">
          <span className="meal-item__cell">
            <span className="meal-item__label">カロリー</span>
            <span className="meal-item__value">{kcal(n.kcal)}kcal</span>
          </span>
          <span className="meal-item__cell">
            <span className="meal-item__label">たんぱく質</span>
            <span className="meal-item__value">{grams(n.protein)}g</span>
          </span>
          <span className="meal-item__cell">
            <span className="meal-item__label">脂質</span>
            <span className="meal-item__value">{grams(n.fat)}g</span>
          </span>
          <span className="meal-item__cell">
            <span className="meal-item__label">炭水化物</span>
            <span className="meal-item__value">{grams(n.carbs)}g</span>
          </span>
        </span>
      </Link>
    </li>
  );
}

function Sources({ entries }: { entries: Entry[] }) {
  const hasKalori = entries.some((e) => e.kind === "kalori");
  const hasMext = entries.some((e) => e.kind === "mext");
  if (!hasKalori && !hasMext) return null;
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
          (「AI推定」の印は、推定値を含むもの。商品ページへのリンクは各記録の詳細にあります)
        </p>
      )}
    </div>
  );
}

export function DayView({
  state,
  featureId,
  error,
  onSelectPerson,
  onDate,
}: {
  state: DayState;
  featureId: string;
  error: string | null;
  onSelectPerson(id: number): void;
  onDate(date: string): void;
}) {
  const intake = sumEntries(state.entries);
  const person = state.people.find((p) => p.id === state.personId);
  const back = encodeURIComponent(dayHref(featureId, state.date, state.personId));
  const goalHref = `/${featureId}/goal/?person=${state.personId}&back=${back}`;
  // 右下のボタン: 今の時刻に合う区分(その人が使っていない間食の区分なら「間食」)
  const nowSlot = slotForNow();
  const fabSlot = state.slots.some((s) => s.id === nowSlot) ? nowSlot : "snack";
  return (
    <div className="meal-screen meal-screen--day">
      <PersonTabs state={state} onSelect={onSelectPerson} />
      <DateBar state={state} onDate={onDate} />
      {error && <p className="meal-error">最新の状態を読み込めませんでした: {error}</p>}
      {state.date > state.today && <p className="note meal-future">先取りの記録です({person?.isSelf ? "自分" : person?.name})</p>}
      <Summary intake={intake} goal={state.goal} goalHref={goalHref} />
      <PfcBalance intake={intake} goal={state.goal} />
      {state.slots.map((slot) => {
        const entries = state.entries.filter((e) => e.slot === slot.id);
        const total = sumEntries(entries);
        return (
          <section key={slot.id} className={`meal-slot meal-slot--${slot.id}`} aria-label={slot.label}>
            <div className="meal-slot__band">
              <SlotIcon slot={slot.id} />
              <h2 className="meal-slot__title">{slot.label}</h2>
              <span className="meal-slot__count">{entries.length}品</span>
              <button
                type="button"
                className="meal-slot__record"
                aria-label={`${slot.label}を記録`}
                onClick={() => navigate(addHref(featureId, state.personId, state.date, slot.id))}
              >
                記録
              </button>
              <span className="meal-slot__kcal">{kcal(total.kcal)}kcal</span>
            </div>
            {entries.length > 0 && (
              <ul className="meal-items">
                {entries.map((e) => (
                  <EntryCard key={e.id} entry={e} href={`/${featureId}/entry/${e.id}/`} />
                ))}
              </ul>
            )}
          </section>
        );
      })}
      <Sources entries={state.entries} />
      <button type="button" className="meal-fab" onClick={() => navigate(addHref(featureId, state.personId, state.date, fabSlot))}>
        <span className="meal-fab__plus" aria-hidden="true">
          ＋
        </span>
        食事を記録
      </button>
    </div>
  );
}
