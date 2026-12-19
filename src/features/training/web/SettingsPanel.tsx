/**
 * 筋トレ記録の設定画面に足す欄(2026-12-16)。
 * - 下の部位で区切る: 上の部位ごとに、種目の選択を下の部位で区切って出すかを選ぶ(ユーザー決定。PR #84 の「部位の表示」から変えた)。
 * - 自分で足した種目: 直す・消す(記録がある種目は消せない)。
 * - 部位の目標(2026-12-17 PR #93。ユーザー決定): 部位ごとに、出すか、間隔の目安と7日間のセット数。初期値は PR #92 までの値。
 *   PR #94(ユーザー依頼): 「下の部位ごと」の切り替えをやめ、上の部位ごとに「全体」と下の部位をいつもすべて並べて、それぞれ選ぶ。
 * - ウィジェットに出す部位(2026-12-19 ユーザー決定「最大10、何を出すかは設定で。8つが初期値」): 選ばなければ自動(いまやるとよい8つ)。
 * - 過去の記録の取り込み: 今のアプリ(筋トレMEMO)の記録を、Claude が作ったファイルから読み込む。
 */
import { useState } from "react";
import type { FeatureScreenProps } from "../../../core/web/feature-api";
import { ALL_MAJORS, chargeLabel, WIDGET_PARTS_AUTO, WIDGET_PARTS_MAX, type Catalog } from "../shared/catalog";
import {
  DEFAULT_TARGETS,
  MAJOR_PARTS,
  parseTargetValue,
  partLabel,
  RECORD_METHODS,
  SUB_PARTS,
  TARGET_INTERVAL_RANGE,
  TARGET_SETS_RANGE,
  targetKeysOf,
  type Exercise,
  type MajorPartId,
  type TargetOverrides,
  type TargetPrefs,
  type TargetValue,
} from "../shared/exercises";
import { ExerciseForm } from "./AddExerciseView";
import { sendCatalogChange, useCatalog } from "./catalog";
import { ImportPanel } from "./ImportPanel";
import { selectSelf } from "./person";

type ApiFetch = (path: string, init?: RequestInit) => Promise<Response>;

/**
 * 種目の選択で、上の部位ごとに下の部位(上部・中部・下部 など)で区切って出すか(2026-12-16 ユーザー決定)。
 * 種目はいつもすべて出し、下の部位の札も付ける。
 */
function PartGrouping({ apiFetch, catalog }: { apiFetch: ApiFetch; catalog: Catalog }) {
  const [error, setError] = useState<string | null>(null);
  // 送っている間は押せなくする(続けて押すと、前の変更の入る前の一覧から送ってしまうため)
  const [busy, setBusy] = useState(false);
  const toggle = async (major: MajorPartId, on: boolean) => {
    const next = ALL_MAJORS.filter((m) => (m === major ? on : catalog.isGrouped(m)));
    setBusy(true);
    try {
      setError(null);
      await sendCatalogChange(apiFetch, "/grouped", { method: "PUT", body: JSON.stringify({ grouped: next }) });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="panel">
      <h3 className="settings-group">下の部位で区切る(自分)</h3>
      <p className="note">チェックした部位は、種目の選択で「上部」「中部」のような下の部位ごとに区切って出します。種目と札は、どちらでもすべて出ます。</p>
      <div className="training-settings__subs training-settings__subs--flat">
        {MAJOR_PARTS.map((m) => (
          <label key={m.id} className="training-settings__check">
            <input type="checkbox" checked={catalog.isGrouped(m.id)} disabled={busy} onChange={(e) => void toggle(m.id, e.target.checked)} />
            {m.label}
          </label>
        ))}
      </div>
      {error && <p className="message message--error">{error}</p>}
    </section>
  );
}

/** 入力中の1行(数字は文字のまま持つ) */
interface DraftRow {
  on: boolean;
  interval: string;
  lo: string;
  hi: string;
}
type Draft = { rows: Record<string, DraftRow> };

const toDraft = (p: TargetPrefs): Draft => ({
  rows: Object.fromEntries(
    Object.entries(p.values).map(([k, v]) => [k, { on: v.on, interval: String(v.intervalDays), lo: String(v.weeklySets[0]), hi: String(v.weeklySets[1]) }]),
  ),
});

const sameValue = (a: TargetValue, b: TargetValue) =>
  a.on === b.on && a.intervalDays === b.intervalDays && a.weeklySets[0] === b.weeklySets[0] && a.weeklySets[1] === b.weeklySets[1];

/** 入力から、初期値と違うところだけを作る。数字が違えば、その部位の名前を返す */
function draftToOverrides(d: Draft): TargetOverrides | { bad: string } {
  const values: Record<string, TargetValue> = {};
  for (const [k, r] of Object.entries(d.rows)) {
    const v = parseTargetValue({ on: r.on, intervalDays: Number(r.interval), weeklySets: [Number(r.lo), Number(r.hi)] });
    if (!v) return { bad: targetName(k) };
    if (!sameValue(v, DEFAULT_TARGETS.values[k]!)) values[k] = v;
  }
  return { values };
}

function targetName(key: string): string {
  const major = MAJOR_PARTS.find((m) => m.id === key);
  if (major) return `${major.label}(全体)`;
  const sub = SUB_PARTS.find((p) => p.id === key)!;
  return `${MAJOR_PARTS.find((m) => m.id === sub.major)!.label}(${sub.label})`;
}

/**
 * 部位の目標(2026-12-17 PR #93。ユーザー決定「分けて出すか、まとめて出すかと、セット数の幅を設定から」「間隔の目安も設定から」)。
 * 種目の選択の充電メーター、ホームの部位の状況、週のセット数のグラフ、「そろそろ」の通知に使う。
 */
function TargetSettings({ apiFetch, catalog }: { apiFetch: ApiFetch; catalog: Catalog }) {
  const [draft, setDraft] = useState<Draft>(() => toDraft(catalog.targetPrefs));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);
  const setRow = (key: string, patch: Partial<DraftRow>) => setDraft((d) => ({ ...d, rows: { ...d.rows, [key]: { ...d.rows[key]!, ...patch } } }));
  const send = async (targets: TargetOverrides | null) => {
    setBusy(true);
    setMessage(null);
    try {
      await sendCatalogChange(apiFetch, "/targets", { method: "PUT", body: JSON.stringify({ targets }) });
      if (targets === null) setDraft(toDraft({ ...DEFAULT_TARGETS }));
      setMessage({ error: false, text: targets === null ? "初期値に戻しました" : "保存しました" });
    } catch (e) {
      setMessage({ error: true, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };
  const save = () => {
    const o = draftToOverrides(draft);
    if ("bad" in o) {
      setMessage({ error: true, text: `${o.bad}の数字を確かめてください(間隔は${TARGET_INTERVAL_RANGE[0]}〜${TARGET_INTERVAL_RANGE[1]}日、セット数は${TARGET_SETS_RANGE[0]}〜${TARGET_SETS_RANGE[1]}で、下限は上限以下)` });
      return;
    }
    void send(o);
  };
  const num = (key: string, field: "interval" | "lo" | "hi", label: string) => (
    <input
      type="text"
      inputMode="numeric"
      className="training-targets__num"
      aria-label={`${targetName(key)}の${label}`}
      value={draft.rows[key]![field]}
      disabled={busy || !draft.rows[key]!.on}
      onChange={(e) => setRow(key, { [field]: e.target.value.replace(/[^0-9]/g, "").slice(0, 2) })}
    />
  );
  return (
    <section className="panel">
      <h3 className="settings-group">部位の目標(自分)</h3>
      <p className="note">
        種目の選択とホームの「棒」と「そろそろ」に使います。間隔の目安は、前回からこの日数が過ぎると「そろそろ」。セット数は、その日までの7日間の目標の幅です。チェックした部位に目標を付けます。「全体」はその部位のすべての種目を、「横」「後ろ」のような下の部位は、その下の部位の種目だけを数えます。両方付けてもかまいません。
      </p>
      <div className="training-targets__row training-targets__legend" aria-hidden="true">
        <span>部位</span>
        <span>間隔の目安</span>
        <span>7日間のセット数</span>
      </div>
      {MAJOR_PARTS.map((m) => {
        const keys = targetKeysOf(m.id);
        return (
          <div key={m.id} className="training-targets__major">
            <div className="training-targets__head">
              <strong>{m.label}</strong>
            </div>
            <ul className="training-targets__rows">
              {keys.map((key) => {
                const sub = SUB_PARTS.find((p) => p.id === key && p.label !== "");
                return (
                  <li key={key} className={draft.rows[key]!.on ? "training-targets__row" : "training-targets__row training-targets__row--off"}>
                    <label className="training-targets__name">
                      <input type="checkbox" checked={draft.rows[key]!.on} disabled={busy} onChange={(e) => setRow(key, { on: e.target.checked })} />
                      {sub ? sub.label : "全体"}
                    </label>
                    <span className="training-targets__field">
                      {num(key, "interval", "間隔の目安")}日
                    </span>
                    <span className="training-targets__field">
                      {num(key, "lo", "セット数の下限")}〜{num(key, "hi", "セット数の上限")}セット
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
      <div className="training-targets__actions">
        <button type="button" disabled={busy} onClick={save}>
          保存
        </button>
        <button type="button" className="button--secondary" disabled={busy} onClick={() => window.confirm("部位の目標を初期値に戻しますか?") && void send(null)}>
          初期値に戻す
        </button>
      </div>
      {message && <p className={message.error ? "message message--error" : "message"}>{message.text}</p>}
    </section>
  );
}

function CustomExercises({ apiFetch, catalog }: { apiFetch: ApiFetch; catalog: Catalog }) {
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const custom = catalog.exercises.filter((e): e is Exercise => !!e.custom);
  const remove = async (e: Exercise) => {
    if (!window.confirm(`「${e.name}」を消しますか?`)) return;
    try {
      setError(null);
      await sendCatalogChange(apiFetch, `/exercises/${e.id}`, { method: "DELETE" });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };
  return (
    <section className="panel">
      <h3 className="settings-group">自分で足した種目</h3>
      {custom.length === 0 ? (
        <p className="note">まだありません。種目の選択の「＋ 種目を追加」から足せます。</p>
      ) : (
        <ul className="training-settings__custom">
          {custom.map((e) =>
            editing === e.id ? (
              <li key={e.id}>
                <ExerciseForm apiFetch={apiFetch} catalog={catalog} exercise={e} onSaved={() => setEditing(null)} onCancel={() => setEditing(null)} />
              </li>
            ) : (
              <li key={e.id}>
                <span>
                  {e.name}
                  <small>
                    {partLabel(e.part)}・{RECORD_METHODS[e.method].label}
                  </small>
                </span>
                <span>
                  <button type="button" className="button--secondary button--small" onClick={() => setEditing(e.id)}>
                    直す
                  </button>{" "}
                  <button type="button" className="button--secondary button--small" onClick={() => void remove(e)}>
                    消す
                  </button>
                </span>
              </li>
            ),
          )}
        </ul>
      )}
      {error && <p className="message message--error">{error}</p>}
    </section>
  );
}

/**
 * iPhone のウィジェットに出す部位(2026-12-19)。部位の目標で出している部位から、10まで選ぶ。並びはホームの「部位の状況」と同じ。
 * 何も選ばなければ自動(いまやるとよい順に8つ)。
 */
function WidgetParts({ apiFetch, catalog }: { apiFetch: ApiFetch; catalog: Catalog }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const targets = catalog.targets;
  // 目標を変えて無くなった部位は数えない
  const chosen = (catalog.data.widgetParts ?? []).filter((k) => targets.some((t) => t.key === k));
  const send = async (parts: string[] | null) => {
    setBusy(true);
    try {
      setError(null);
      await sendCatalogChange(apiFetch, "/widget-parts", { method: "PUT", body: JSON.stringify({ parts }) });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const toggle = (key: string, on: boolean) => void send(targets.map((t) => t.key).filter((k) => (k === key ? on : chosen.includes(k))));
  const full = chosen.length >= WIDGET_PARTS_MAX;
  return (
    <section className="panel">
      <h3 className="settings-group">ウィジェットに出す部位(自分)</h3>
      <p className="note">
        iPhone のウィジェットの「筋トレ」に出す部位を、{WIDGET_PARTS_MAX}まで選べます。何も選ばなければ自動で、いまやるとよい順に{WIDGET_PARTS_AUTO}つ出します。
        並びはホームの「部位の状況」と同じです。
      </p>
      <p className="training-settings__count" aria-live="polite">
        {chosen.length === 0 ? `自動(${Math.min(WIDGET_PARTS_AUTO, targets.length)}つ)` : `${chosen.length} / ${WIDGET_PARTS_MAX} を選んでいます`}
        {chosen.length > 0 && (
          <button type="button" className="button--secondary button--small" disabled={busy} onClick={() => void send(null)}>
            自動に戻す
          </button>
        )}
      </p>
      <div className="training-settings__subs training-settings__subs--flat">
        {targets.map((t) => {
          const on = chosen.includes(t.key);
          return (
            <label key={t.key} className="training-settings__check">
              <input type="checkbox" checked={on} disabled={busy || (!on && full)} onChange={(e) => toggle(t.key, e.target.checked)} />
              {chargeLabel({ major: t.major, subLabel: t.sub?.label ?? null })}
            </label>
          );
        })}
      </div>
      {targets.length === 0 && <p className="note">「部位の目標」で出す部位が無いので、選べません。</p>}
      {error && <p className="message message--error">{error}</p>}
    </section>
  );
}

export function SettingsPanel({ apiFetch }: FeatureScreenProps) {
  // 設定は本人の分。家族の記録を開いていたら、本人に戻してから種目の一覧を読む(一覧の入れ物は1つなので)
  useState(() => selectSelf());
  const { catalog, error } = useCatalog(apiFetch);
  if (!catalog) return error ? <p className="message message--error">{error}</p> : null;
  return (
    <>
      <PartGrouping apiFetch={apiFetch} catalog={catalog} />
      <TargetSettings apiFetch={apiFetch} catalog={catalog} />
      <WidgetParts apiFetch={apiFetch} catalog={catalog} />
      <CustomExercises apiFetch={apiFetch} catalog={catalog} />
      <ImportPanel apiFetch={apiFetch} catalog={catalog} />
    </>
  );
}
