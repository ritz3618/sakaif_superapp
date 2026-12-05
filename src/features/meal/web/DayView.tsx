/**
 * 1日の画面(カロミルに準拠。13-3)。
 * 上から: 人のタブ → 日付(前後の日・カレンダー) → 目標に対するいまの摂取量 → 食事区分ごとの記録。
 */
import { Link, navigate } from "../../../core/web/feature-api";
import { entryNutrients, sumEntries } from "../shared/nutrition";
import type { DayState, Entry } from "../shared/types";
import { addDays, dateLabel, kcal } from "./format";
import { Summary } from "./Summary";

export function dayHref(featureId: string, date: string, personId: number): string {
  return `/${featureId}/?date=${date}&person=${personId}`;
}

function PersonTabs({ state, onSelect }: { state: DayState; onSelect(id: number): void }) {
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
        <span>{dateLabel(state.date)}</span>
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
        <button type="button" className="button--secondary button--small meal-datebar__today" onClick={() => onDate(state.today)}>
          今日
        </button>
      )}
    </div>
  );
}

function EntryRow({ entry, href }: { entry: Entry; href: string }) {
  const n = entryNutrients(entry);
  return (
    <li>
      <Link className="meal-entry" href={href}>
        <span className="meal-entry__main">
          <span className="meal-entry__name">{entry.name}</span>
          <span className="meal-entry__sub">
            {entry.baseLabel}
            {entry.ratio !== 100 && ` × ${entry.ratio}%`}
            {entry.time && ` ・ ${entry.time}`}
          </span>
        </span>
        <span className="meal-entry__kcal">{kcal(n.kcal)} kcal</span>
      </Link>
    </li>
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
  return (
    <div className="meal-screen">
      <PersonTabs state={state} onSelect={onSelectPerson} />
      <DateBar state={state} onDate={onDate} />
      {error && <p className="meal-error">最新の状態を読み込めませんでした: {error}</p>}
      {state.date > state.today && <p className="note meal-future">先取りの記録です({person?.isSelf ? "自分" : person?.name})</p>}
      <Summary intake={intake} goal={state.goal} goalHref={`/${featureId}/goal/?person=${state.personId}&back=${back}`} />
      {state.slots.map((slot) => {
        const entries = state.entries.filter((e) => e.slot === slot.id);
        const total = sumEntries(entries);
        return (
          <section key={slot.id} className="panel meal-slot">
            <div className="meal-slot__head">
              <h2 className="meal-slot__title">{slot.label}</h2>
              <span className="meal-slot__kcal">{entries.length > 0 ? `${kcal(total.kcal)} kcal` : ""}</span>
              <button
                type="button"
                className="meal-slot__add"
                aria-label={`${slot.label}に追加`}
                onClick={() => navigate(`/${featureId}/add/?person=${state.personId}&date=${state.date}&slot=${slot.id}`)}
              >
                ＋
              </button>
            </div>
            {entries.length > 0 && (
              <ul className="meal-entries">
                {entries.map((e) => (
                  <EntryRow key={e.id} entry={e} href={`/${featureId}/entry/${e.id}/`} />
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}
