/**
 * 体重とグラフの画面(/<機能ID>/weight/?person=&back=。手順5、引き継ぎメモ 13-6)。
 * - グラフ: 摂取カロリーの棒と体重の線を、横軸(日付)をそろえて上下に2つ並べる(13-10。1つのグラフに縦軸は1本)。
 *   1週間・1か月・3か月・6か月に切り替える。体重は、その日いちばん早い時刻の値(ユーザー決定 2026-12-05)。
 * - 体重の手入力と、記録の一覧(1日に複数あれば全部出す。消せる)。
 * iPhone のショートカットから送る設定は、食事記録の設定画面にある。
 * 第二段階: グラフの下に、先週のふりかえり・推定消費カロリー・基礎代謝・体重予測・週平均(AnalysisPanels)。
 */
import { useCallback, useEffect, useState } from "react";
import { featureSettingsPath } from "../../../core/shared/feature";
import { BarChart, LineChart, Link, useBackLink, type FeatureScreenProps } from "../../../core/web/feature-api";
import { BODY_FAT_MAX, BODY_FAT_MIN, WEIGHT_MAX, WEIGHT_MIN } from "../shared/weight";
import type { Person, TrendDay, WeightRecord } from "../shared/types";
import { errorText, kcal, queryId, queryParam } from "./format";
import { AnalysisPanels } from "./AnalysisPanels";

const PERIODS = [
  { days: 7, label: "1週間" },
  { days: 30, label: "1か月" },
  { days: 90, label: "3か月" },
  { days: 180, label: "6か月" },
] as const;

interface Trend {
  from: string;
  to: string;
  days: TrendDay[];
  goalKcal: number | null;
}

const DAY_MS = 86_400_000;

/** from〜to の日付を1日ずつ並べる */
function datesBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += DAY_MS) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

const md = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
const kg = (v: number) => (Math.round(v * 10) / 10).toFixed(1);

function nowJst(): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
    .format(new Date())
    .split(" ");
  return { date: parts[0]!, time: parts[1]!.slice(0, 5) };
}

/** 今日(日本時間)から n 日前の日付 */
function daysAgo(n: number): string {
  return new Date(Date.parse(`${nowJst().date}T00:00:00Z`) - n * DAY_MS).toISOString().slice(0, 10);
}

export function WeightScreen({ apiFetch, featureId }: Pick<FeatureScreenProps, "apiFetch"> & { featureId: string }) {
  const personId = queryId("person");
  const backParam = queryParam("back");
  const back = backParam && backParam.startsWith(`/${featureId}/`) ? backParam : `/${featureId}/`;
  useBackLink({ href: back });
  const [days, setDays] = useState<number>(30);
  const [trend, setTrend] = useState<Trend | null>(null);
  const [weights, setWeights] = useState<WeightRecord[] | null>(null);
  const [person, setPerson] = useState<Person | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [draft, setDraft] = useState(() => ({ ...nowJst(), kg: "", bodyFat: "" }));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** 体重を入れたり消したりしたら、分析も読み直す */
  const [reloads, setReloads] = useState(0);

  const load = useCallback(async () => {
    if (!personId) return;
    try {
      const [t, w] = await Promise.all([
        apiFetch(`/trend?person=${personId}&days=${days}`).then((r) => r.json() as Promise<Trend>),
        apiFetch(`/weights?person=${personId}&from=${daysAgo(days - 1)}`).then((r) => r.json() as Promise<{ weights: WeightRecord[] }>),
      ]);
      setTrend(t);
      setWeights(w.weights);
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, [apiFetch, days, personId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!personId) return;
    void (async () => {
      try {
        const people = (await (await apiFetch("/people")).json()) as Person[];
        setPerson(people.find((p) => p.id === personId) ?? null);
      } catch {
        // 名前が出ないだけなので、知らせない
      }
    })();
  }, [apiFetch, personId]);

  if (!personId) return <p className="message message--error">開き方が正しくありません。</p>;

  const save = async () => {
    setBusy(true);
    try {
      const response = await apiFetch("/weights", {
        method: "POST",
        body: JSON.stringify({ personId, date: draft.date, time: draft.time, kg: draft.kg, bodyFat: draft.bodyFat === "" ? null : draft.bodyFat }),
      });
      await response.json();
      setDraft({ ...nowJst(), kg: "", bodyFat: "" });
      await load();
      setReloads((n) => n + 1);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (w: WeightRecord) => {
    if (!window.confirm(`${md(w.date)} ${w.time} の ${kg(w.kg)} kg を消しますか?`)) return;
    try {
      await apiFetch(`/weights/${w.id}`, { method: "DELETE" });
      await load();
      setReloads((n) => n + 1);
    } catch (e) {
      setError(errorText(e));
    }
  };

  const dates = trend ? datesBetween(trend.from, trend.to) : [];
  const byDate = new Map(trend?.days.map((d) => [d.date, d]));
  const labels = dates.map(md);
  const kcalValues = dates.map((d) => byDate.get(d)?.kcal ?? null);
  const weightPoints = dates.flatMap((d, i) => {
    const w = byDate.get(d)?.weight;
    return w === null || w === undefined ? [] : [{ x: i + 0.5, y: w }];
  });
  const common = { labels, selected, onSelect: setSelected };
  const sel = selected !== null ? dates[selected] : undefined;
  const selDay = sel ? byDate.get(sel) : undefined;
  const LIST_LIMIT = 14;
  const shownWeights = showAll ? (weights ?? []) : (weights ?? []).slice(0, LIST_LIMIT);
  const valid = draft.kg !== "" && Number(draft.kg) >= WEIGHT_MIN && Number(draft.kg) <= WEIGHT_MAX && /^\d{4}-\d{2}-\d{2}$/.test(draft.date);

  return (
    <div className="meal-screen">
      <section className="panel">
        <h2 className="meal-label">体重とカロリー{person ? `(${person.isSelf ? "自分" : person.name})` : ""}</h2>
        <div className="meal-segment" role="tablist" aria-label="期間">
          {PERIODS.map((p) => (
            <button
              key={p.days}
              type="button"
              role="tab"
              aria-selected={days === p.days}
              className={days === p.days ? "meal-segment__item meal-segment__item--on" : "meal-segment__item"}
              onClick={() => {
                setDays(p.days);
                setSelected(null);
              }}
            >
              {p.label}
            </button>
          ))}
        </div>
        {!trend && !error && <p className="note">読み込み中…</p>}
        {trend && (
          <>
            <p className="meal-weight__selected" aria-live="polite">
              {sel
                ? `${md(sel)}: ${selDay?.kcal != null ? `${kcal(selDay.kcal)} kcal(${selDay.entries}件)` : "記録なし"} ・ ${selDay?.weight != null ? `${kg(selDay.weight)} kg` : "体重なし"}`
                : "グラフを押すと、その日の値が出ます"}
            </p>
            <BarChart
              {...common}
              title="摂取カロリー(kcal)"
              values={kcalValues}
              reference={trend.goalKcal !== null ? { value: trend.goalKcal, label: `目標 ${kcal(trend.goalKcal)}` } : null}
              format={(v) => `${kcal(v)} kcal`}
              tick={(v) => String(Math.round(v))}
            />
            <LineChart
              {...common}
              title="体重(kg。その日いちばん早い時刻の値)"
              points={weightPoints}
              format={kg}
              valueAt={(i) => {
                const w = byDate.get(dates[i] ?? "")?.weight;
                return w === null || w === undefined ? null : `${kg(w)} kg`;
              }}
            />
            {weightPoints.length === 0 && <p className="note">この期間の体重の記録はまだありません。</p>}
          </>
        )}
      </section>

      <AnalysisPanels key={reloads} apiFetch={apiFetch} personId={personId} goalHref={`/${featureId}/goal/?person=${personId}&back=${encodeURIComponent(window.location.pathname + window.location.search)}`} />

      <section className="panel meal-form">
        <h2 className="meal-label">体重を入れる</h2>
        <div className="meal-field-row">
          <label className="meal-field">
            <span>日付</span>
            <input type="date" value={draft.date} onChange={(e) => setDraft({ ...draft, date: e.target.value })} />
          </label>
          <label className="meal-field">
            <span>時刻</span>
            <input type="time" value={draft.time} onChange={(e) => setDraft({ ...draft, time: e.target.value })} />
          </label>
        </div>
        <div className="meal-field-row">
          <label className="meal-field">
            <span>体重</span>
            <span className="meal-field__unit">
              <input type="number" inputMode="decimal" step="0.1" value={draft.kg} onChange={(e) => setDraft({ ...draft, kg: e.target.value })} />
              kg
            </span>
          </label>
          <label className="meal-field">
            <span>体脂肪率(任意)</span>
            <span className="meal-field__unit">
              <input
                type="number"
                inputMode="decimal"
                step="0.1"
                min={BODY_FAT_MIN}
                max={BODY_FAT_MAX}
                value={draft.bodyFat}
                onChange={(e) => setDraft({ ...draft, bodyFat: e.target.value })}
              />
              %
            </span>
          </label>
        </div>
        {error && <p className="message message--error">{error}</p>}
        <div className="buttons">
          <button type="button" disabled={busy || !valid} onClick={() => void save()}>
            保存
          </button>
        </div>
        {person?.isSelf && (
          <p className="note">
            iPhone のヘルスケアの体重を、ショートカットで毎朝送ることもできます(<Link href={featureSettingsPath(featureId)}>食事記録の設定</Link>)。
          </p>
        )}
      </section>

      <section className="panel">
        <h2 className="meal-label">体重の記録</h2>
        {weights && weights.length === 0 && <p className="note">この期間の記録はありません。</p>}
        <ul className="meal-weights">
          {shownWeights.map((w) => (
            <li key={w.id} className="meal-weights__row">
              <span className="meal-weights__when">
                {md(w.date)} {w.time}
              </span>
              <span className="meal-weights__kg">{kg(w.kg)} kg</span>
              <span className="meal-weights__sub">
                {w.bodyFat !== null ? `体脂肪 ${w.bodyFat}% ・ ` : ""}
                {w.source === "manual" ? "手入力" : "ショートカット"}
              </span>
              <button type="button" className="meal-weights__delete" aria-label={`${md(w.date)} ${w.time} の体重を消す`} onClick={() => void remove(w)}>
                ×
              </button>
            </li>
          ))}
        </ul>
        {!showAll && (weights?.length ?? 0) > LIST_LIMIT && (
          <button type="button" className="button--secondary button--small" onClick={() => setShowAll(true)}>
            すべて表示({weights?.length}件)
          </button>
        )}
      </section>
    </div>
  );
}
