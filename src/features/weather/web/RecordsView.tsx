/**
 * 記録の画面。自分と相手をタブで切り替えて見られる(10-5d)。直せる・消せるのは自分の記録だけ。
 */
import { useCallback, useEffect, useState } from "react";
import { formatChange } from "../shared/judge";
import type { SymptomRecord, WeatherState } from "../shared/types";
import { dateLabel, dayOf, duration, fixed1, fromLocalInput, hm, toLocalInput } from "./format";

type ApiFetch = (path: string, init?: RequestInit) => Promise<Response>;

const SEVERITY = ["", "弱", "中", "強"];
const DAYS = 60;

function EditRow({ record, apiFetch, onDone }: { record: SymptomRecord; apiFetch: ApiFetch; onDone(): void }) {
  const [start, setStart] = useState(toLocalInput(record.startedAt));
  const [end, setEnd] = useState(record.endedAt ? toLocalInput(record.endedAt) : "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const startedAt = fromLocalInput(start);
    const endedAt = record.endedAt ? fromLocalInput(end) : undefined;
    if (!startedAt || endedAt === null) {
      setError("時刻を入れてください");
      return;
    }
    setBusy(true);
    try {
      await apiFetch(`/records/${record.id}`, { method: "PATCH", body: JSON.stringify({ startedAt, ...(endedAt ? { endedAt } : {}) }) });
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  return (
    <div className="weather-record__edit">
      <label>
        始まり <input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
      </label>
      {record.endedAt && (
        <label>
          終わり <input type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} />
        </label>
      )}
      {error && <p className="weather-error">{error}</p>}
      <div className="buttons">
        <button type="button" className="button--secondary button--small" disabled={busy} onClick={onDone}>
          やめる
        </button>
        <button type="button" className="button--small" disabled={busy} onClick={save}>
          保存
        </button>
      </div>
    </div>
  );
}

function endText(r: SymptomRecord, now: number): string {
  const start = Date.parse(r.startedAt);
  if (!r.endedAt) return `${hm(start)}〜 続いている(${duration(now - start)})`;
  const end = Date.parse(r.endedAt);
  const reason = r.endReason === "auto" ? "・自動で終了" : "";
  return `${hm(start)}〜${hm(end)}(${duration(end - start)}${reason})`;
}

export function RecordsView({ state, apiFetch, now }: { state: WeatherState; apiFetch: ApiFetch; now: number }) {
  const [userId, setUserId] = useState(state.me.userId);
  const [records, setRecords] = useState<SymptomRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const mine = userId === state.me.userId;

  const load = useCallback(async () => {
    try {
      const response = await apiFetch(`/records?user=${userId}&days=${DAYS}`);
      setRecords((await response.json()) as SymptomRecord[]);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [apiFetch, userId]);

  useEffect(() => {
    setRecords(null);
    void load();
  }, [load]);

  const remove = async (r: SymptomRecord) => {
    if (!window.confirm(`${dateLabel(dayOf(Date.parse(r.startedAt)))} ${hm(Date.parse(r.startedAt))} の「${r.symptomLabel}」を削除しますか?`)) return;
    try {
      await apiFetch(`/records/${r.id}`, { method: "DELETE" });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const groups = new Map<string, SymptomRecord[]>();
  for (const r of records ?? []) {
    const day = dayOf(Date.parse(r.startedAt));
    groups.set(day, [...(groups.get(day) ?? []), r]);
  }

  return (
    <>
      {state.users.length > 1 && (
        <div className="weather-daytabs" role="tablist" aria-label="誰の記録か">
          {state.users.map((u) => (
            <button
              key={u.userId}
              type="button"
              role="tab"
              aria-selected={u.userId === userId}
              className={u.userId === userId ? "weather-daytab weather-daytab--on" : "weather-daytab"}
              onClick={() => setUserId(u.userId)}
            >
              {u.name}
            </button>
          ))}
        </div>
      )}
      {error && <p className="weather-error">{error}</p>}
      {!records && !error && <p className="weather-note">読み込み中…</p>}
      {records && records.length === 0 && <p className="weather-empty">過去{DAYS}日の記録はありません。</p>}
      {[...groups.entries()].map(([day, list]) => (
        <section key={day} className="weather-card weather-records">
          <h2 className="weather-card__title">{dateLabel(day)}</h2>
          <ul>
            {list.map((r) => (
              <li key={r.id} className="weather-record">
                <div className="weather-record__head">
                  <span className="weather-record__name">{r.symptomLabel}</span>
                  {r.severity && <span className="weather-chip">{SEVERITY[r.severity]}</span>}
                  {r.medicine !== null && <span className="weather-chip">{r.medicine ? "薬あり" : "薬なし"}</span>}
                </div>
                <p className="weather-record__time">{endText(r, now)}</p>
                <p className="weather-record__pressure">
                  {r.pressure === null ? "気圧の値なし" : `${fixed1(r.pressure)}hPa・3時間 ${formatChange(r.change3h)}・6時間 ${formatChange(r.change6h)}`}
                  {r.placeName && `(${r.placeName})`}
                </p>
                {mine &&
                  (editing === r.id ? (
                    <EditRow
                      record={r}
                      apiFetch={apiFetch}
                      onDone={() => {
                        setEditing(null);
                        void load();
                      }}
                    />
                  ) : (
                    <div className="buttons">
                      <button type="button" className="button--secondary button--small" onClick={() => setEditing(r.id)}>
                        時刻を直す
                      </button>
                      <button type="button" className="button--secondary button--small" onClick={() => remove(r)}>
                        削除
                      </button>
                    </div>
                  ))}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}
