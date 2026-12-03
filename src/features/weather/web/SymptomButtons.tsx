/**
 * 症状のボタン(10-5c)。
 * - 1回押せば記録が終わる。押したあと30秒だけ「取り消す」「詳しく」を出す(2026-12-04 に5秒から変更、ユーザー決定)。
 * - 気圧のグラフで時刻を選んでいれば、その時刻に始まったものとして記録する。選んでいなければ今(2026-12-04 ユーザー決定)。
 * - 押したボタンは「続いている ○時間○分」に変わり、横に「治った」を出す。
 * - 「治った」を押さずに3時間以内に同じボタンを押したときだけ、「まだ続いている」「新しく始まった」の2択を出す。
 * - 詳しくは任意で、強さ・始まった時刻のずれ・薬を選ぶだけ(文字の入力なし)。
 * - ボタンの場所の大きさは、4つのときの大きさ(2列×2段)のまま変えない。ボタンが増えたら、列と段を増やして
 *   1つずつを小さくする(12-01 ユーザーの依頼)。
 */
import { useEffect, useRef, useState } from "react";
import { ApiError } from "../../../core/web/feature-api";
import type { Symptom, SymptomRecord } from "../shared/types";
import { duration, hm } from "./format";

type ApiFetch = (path: string, init?: RequestInit) => Promise<Response>;

const UNDO_MS = 30_000;
const SEVERITIES = [
  { value: 1, label: "弱" },
  { value: 2, label: "中" },
  { value: 3, label: "強" },
];
const OFFSETS = [
  { value: 0, label: "今" },
  { value: 30, label: "30分前" },
  { value: 60, label: "1時間前" },
  { value: 120, label: "2時間前" },
];

function post(apiFetch: ApiFetch, path: string, body?: unknown, method = "POST") {
  return apiFetch(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
}

/** 押した直後に出す「取り消す」「詳しく」 */
function JustRecorded({
  record,
  onUndo,
  onDetail,
  onClose,
}: {
  record: SymptomRecord;
  onUndo(): void;
  onDetail(): void;
  onClose(): void;
}) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const timer = window.setTimeout(() => close.current(), UNDO_MS);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <div className="weather-toast" role="status">
      <span className="weather-toast__text">
        {record.symptomLabel}を記録しました
      </span>
      <button type="button" className="button--secondary button--small" onClick={onUndo}>
        取り消す
      </button>
      <button type="button" className="button--small" onClick={onDetail}>
        詳しく
      </button>
    </div>
  );
}

/** 詳しく(強さ・始まった時刻のずれ・薬)。押した時点からのずれで、始まった時刻を直す */
function DetailSheet({ record, apiFetch, onDone }: { record: SymptomRecord; apiFetch: ApiFetch; onDone(active?: SymptomRecord[]): void }) {
  const pressed = Date.parse(record.pressedAt);
  const currentOffset = Math.round((pressed - Date.parse(record.startedAt)) / 60000);
  // グラフで選んだ時刻で記録したときは、その時刻も選べるようにし、初めはそれを選んでおく
  const offsets = OFFSETS.some((o) => o.value === currentOffset)
    ? OFFSETS
    : [{ value: currentOffset, label: `${hm(Date.parse(record.startedAt))}(選んだ時刻)` }, ...OFFSETS];
  const [severity, setSeverity] = useState<number | null>(record.severity);
  const [offset, setOffset] = useState<number>(currentOffset);
  const [medicine, setMedicine] = useState<boolean | null>(record.medicine);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    try {
      const response = await post(
        apiFetch,
        `/records/${record.id}`,
        { severity, medicine, ...(offset !== currentOffset ? { startedAt: new Date(pressed - offset * 60000).toISOString() } : {}) },
        "PATCH",
      );
      const result = (await response.json()) as { active: SymptomRecord[] };
      onDone(result.active);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  const Choice = <T,>({ options, value, onChange }: { options: { value: T; label: string }[]; value: T; onChange(v: T): void }) => (
    <div className="weather-choices">
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          className={o.value === value ? "weather-choice weather-choice--on" : "weather-choice"}
          aria-pressed={o.value === value}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
  return (
    <div className="weather-sheet" role="dialog" aria-label={`${record.symptomLabel}の詳しい内容`}>
      <div className="weather-sheet__panel">
        <h3 className="weather-sheet__title">{record.symptomLabel}(詳しく)</h3>
        <p className="weather-sheet__label">強さ</p>
        <Choice options={[{ value: null as number | null, label: "なし" }, ...SEVERITIES]} value={severity} onChange={setSeverity} />
        <p className="weather-sheet__label">始まったのは</p>
        <Choice options={offsets} value={offset} onChange={setOffset} />
        <p className="weather-sheet__label">薬</p>
        <Choice
          options={[
            { value: null as boolean | null, label: "未選択" },
            { value: true, label: "飲んだ" },
            { value: false, label: "飲んでいない" },
          ]}
          value={medicine}
          onChange={setMedicine}
        />
        {error && <p className="weather-error">{error}</p>}
        <div className="buttons">
          <button type="button" className="button--secondary" disabled={busy} onClick={() => onDone()}>
            やめる
          </button>
          <button type="button" disabled={busy} onClick={save}>
            保存
          </button>
        </div>
      </div>
    </div>
  );
}

/** ボタンが小さいときの経過時間(1:05) */
function shortDuration(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60000));
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
}

/** ボタンの数から、列と段を決める(場所の大きさは変えない) */
export function symptomGrid(count: number): { cols: number; rows: number } {
  const cols = count <= 4 ? 2 : count <= 6 ? 3 : 4;
  return { cols, rows: Math.max(1, Math.ceil(count / cols)) };
}

export function SymptomButtons({
  symptoms,
  active,
  apiFetch,
  now,
  onActive,
  hasPlace,
  recordAt,
}: {
  symptoms: readonly Symptom[];
  active: readonly SymptomRecord[];
  apiFetch: ApiFetch;
  now: number;
  onActive(active: SymptomRecord[]): void;
  hasPlace: boolean;
  /** 記録する時刻(グラフで選んだ時刻、UTC ミリ秒)。null なら今 */
  recordAt: number | null;
}) {
  const when = recordAt === null ? {} : { startedAt: new Date(recordAt).toISOString() };
  const [busy, setBusy] = useState<number | null>(null);
  const [recent, setRecent] = useState<SymptomRecord | null>(null);
  const [detail, setDetail] = useState<SymptomRecord | null>(null);
  const [choice, setChoice] = useState<SymptomRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const grid = symptomGrid(symptoms.length);

  const run = async (key: number, action: () => Promise<Response>) => {
    setBusy(key);
    setError(null);
    try {
      const response = await action();
      const result = (await response.json()) as { record?: SymptomRecord; active: SymptomRecord[] };
      onActive(result.active);
      return result.record ?? null;
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) return null;
      setError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      setBusy(null);
    }
  };

  const press = async (symptom: Symptom) => {
    const running = active.find((r) => r.symptomId === symptom.id);
    if (running) {
      setChoice(running);
      return;
    }
    const record = await run(symptom.id, () => post(apiFetch, "/records", { symptomId: symptom.id, ...when }));
    if (record) setRecent(record);
  };

  return (
    <div className="weather-symptoms">
      <div
        className={`weather-symptoms__grid weather-symptoms__grid--c${grid.cols} weather-symptoms__grid--r${grid.rows}`}
        style={{ gridTemplateColumns: `repeat(${grid.cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${grid.rows}, minmax(0, 1fr))` }}
      >
        {symptoms.map((s) => {
          const running = active.find((r) => r.symptomId === s.id);
          if (!running) {
            return (
              <button key={s.id} type="button" className="weather-symptom" disabled={busy !== null} onClick={() => press(s)}>
                {s.label}
              </button>
            );
          }
          return (
            <div key={s.id} className="weather-symptom weather-symptom--active">
              <button type="button" className="weather-symptom__main" disabled={busy !== null} onClick={() => press(s)}>
                <span className="weather-symptom__name">{s.label}</span>
                <span className="weather-symptom__elapsed">
                  {grid.cols <= 2 ? `続いている ${duration(now - Date.parse(running.startedAt))}` : shortDuration(now - Date.parse(running.startedAt))}
                </span>
              </button>
              <button
                type="button"
                className="weather-symptom__cure"
                disabled={busy !== null}
                onClick={() => run(running.id, () => post(apiFetch, `/records/${running.id}/cure`))}
              >
                治った
              </button>
            </div>
          );
        })}
      </div>
      {symptoms.length === 0 && <p className="weather-note">症状のボタンは、設定で追加できます。</p>}
      {!hasPlace && <p className="weather-note">地点が未登録のため、気圧は記録されません。</p>}
      {error && <p className="weather-error">{error}</p>}
      {choice && (
        <div className="weather-toast weather-toast--choice" role="dialog" aria-label={`${choice.symptomLabel}の記録`}>
          <span className="weather-toast__text">{choice.symptomLabel}は</span>
          <button
            type="button"
            className="button--small"
            disabled={busy !== null}
            onClick={async () => {
              await run(choice.id, () => post(apiFetch, `/records/${choice.id}/continue`));
              setChoice(null);
            }}
          >
            まだ続いている
          </button>
          <button
            type="button"
            className="button--small"
            disabled={busy !== null}
            onClick={async () => {
              const record = await run(choice.id, () => post(apiFetch, `/records/${choice.id}/restart`, when));
              setChoice(null);
              if (record) setRecent(record);
            }}
          >
            新しく始まった
          </button>
          <button type="button" className="button--secondary button--small" onClick={() => setChoice(null)}>
            やめる
          </button>
        </div>
      )}
      {recent && !detail && (
        <JustRecorded
          key={recent.id}
          record={recent}
          onClose={() => setRecent(null)}
          onUndo={async () => {
            const target = recent;
            setRecent(null);
            await run(target.id, () => post(apiFetch, `/records/${target.id}`, undefined, "DELETE"));
          }}
          onDetail={() => setDetail(recent)}
        />
      )}
      {detail && (
        <DetailSheet
          record={detail}
          apiFetch={apiFetch}
          onDone={(next) => {
            if (next) onActive(next);
            setDetail(null);
            setRecent(null);
          }}
        />
      )}
    </div>
  );
}
