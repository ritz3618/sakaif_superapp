/**
 * 天気・気圧の設定画面に足す欄(宣言した設定項目の下に出る)。
 * - 症状のボタン(本人ごと): 名前の編集・追加・並べ替え・削除(10-5f、10-8)
 * - 記録からの基準(本人ごと): 症状ごとの候補を根拠の回数とともに出し、本人が押して反映する(10-5d、10-5e)
 * - 地点の管理への入口
 */
import { useCallback, useEffect, useState } from "react";
import { Link, type FeatureScreenProps } from "../../../core/web/feature-api";
import { CANDIDATES } from "../shared/learning";
import { formatChange } from "../shared/judge";
import type { LearnedThresholds, LearningCandidate, LearningResult, Symptom } from "../shared/types";

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function SymptomEditor({ apiFetch }: Pick<FeatureScreenProps, "apiFetch">) {
  const [symptoms, setSymptoms] = useState<Symptom[] | null>(null);
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [label, setLabel] = useState("");
  const [error, setError] = useState<string | null>(null);

  const call = useCallback(
    async (path: string, init?: RequestInit) => {
      try {
        const response = await apiFetch(path, init);
        const next = (await response.json()) as Symptom[];
        setSymptoms(next);
        setDrafts(Object.fromEntries(next.map((s) => [s.id, s.label])));
        setError(null);
        return true;
      } catch (e) {
        setError(message(e));
        return false;
      }
    },
    [apiFetch],
  );

  useEffect(() => {
    void call("/symptoms");
  }, [call]);

  const move = (index: number, delta: number) => {
    if (!symptoms) return;
    const ids = symptoms.map((s) => s.id);
    const [id] = ids.splice(index, 1);
    ids.splice(index + delta, 0, id!);
    void call("/symptoms/order", { method: "POST", body: JSON.stringify({ ids }) });
  };

  return (
    <section className="panel">
      <h3 className="settings-group">症状のボタン(自分)</h3>
      <p className="note">気圧の画面に並ぶボタンです。名前を変えても、これまでの記録とつながったままです。消したボタンの記録も残ります。</p>
      {!symptoms && !error && <p className="note">読み込み中…</p>}
      <ul className="weather-symptom-list">
        {symptoms?.map((s, i) => (
          <li key={s.id} className="weather-place__row">
            <input
              type="text"
              value={drafts[s.id] ?? s.label}
              maxLength={12}
              aria-label="ボタンの名前"
              onChange={(e) => setDrafts({ ...drafts, [s.id]: e.target.value })}
            />
            <button
              type="button"
              className="button--small"
              disabled={!drafts[s.id]?.trim() || drafts[s.id] === s.label}
              onClick={() => void call(`/symptoms/${s.id}`, { method: "PATCH", body: JSON.stringify({ label: drafts[s.id] }) })}
            >
              保存
            </button>
            <button type="button" className="button--secondary button--small" aria-label="上へ" disabled={i === 0} onClick={() => move(i, -1)}>
              ↑
            </button>
            <button type="button" className="button--secondary button--small" aria-label="下へ" disabled={i === symptoms.length - 1} onClick={() => move(i, 1)}>
              ↓
            </button>
            <button
              type="button"
              className="button--secondary button--small"
              onClick={() => window.confirm(`「${s.label}」のボタンを消しますか?(記録は残ります)`) && void call(`/symptoms/${s.id}`, { method: "DELETE" })}
            >
              削除
            </button>
          </li>
        ))}
      </ul>
      <form
        className="weather-search"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await call("/symptoms", { method: "POST", body: JSON.stringify({ label }) })) setLabel("");
        }}
      >
        <input type="text" value={label} maxLength={12} placeholder="ボタンを追加(例: めまい)" onChange={(e) => setLabel(e.target.value)} />
        <button type="submit" disabled={!label.trim()}>
          追加
        </button>
      </form>
      {error && <p className="setting__message">{error}</p>}
    </section>
  );
}

const KIND_LABEL: Record<LearningCandidate["kind"], string> = {
  drop3: "3時間の下降",
  rise3: "3時間の上昇",
  drop6: "6時間の下降(参考)",
};

function rate(onsets: number, hours: number): string {
  if (hours === 0) return "—";
  return `${onsets}回 / ${hours}時間`;
}

function Candidate({
  candidate,
  label,
  learned,
  onApply,
}: {
  candidate: LearningCandidate;
  label: string;
  learned: LearnedThresholds;
  onApply(kind: "drop" | "rise", value: number, from: string): void;
}) {
  const applyKind = candidate.kind === "drop3" ? "drop" : candidate.kind === "rise3" ? "rise" : null;
  const sign = candidate.kind === "rise3" ? 1 : -1;
  const applied = applyKind && candidate.value !== null && learned[applyKind] === candidate.value && learned[`${applyKind}From`] === label;
  const smallest = CANDIDATES[candidate.kind][0]!;
  return (
    <div className="weather-learn__row">
      <p className="weather-learn__kind">
        {KIND_LABEL[candidate.kind]}:{" "}
        {candidate.value === null ? <span className="note">差ははっきりしません</span> : <strong>{formatChange(sign * candidate.value)}hPa 以上</strong>}
      </p>
      <p className="note">
        {candidate.value === null
          ? `${formatChange(sign * smallest)}hPa 以上の時間: ${rate(candidate.exposedOnsets, candidate.exposedHours)}、それ以外: ${rate(candidate.otherOnsets, candidate.otherHours)}`
          : `その変化があった時間: ${rate(candidate.exposedOnsets, candidate.exposedHours)}、なかった時間: ${rate(candidate.otherOnsets, candidate.otherHours)}(症状が始まった回数)`}
      </p>
      {applyKind && candidate.value !== null && (
        <button type="button" className="button--small" disabled={!!applied} onClick={() => onApply(applyKind, candidate.value!, label)}>
          {applied ? "反映済み" : "この値を反映"}
        </button>
      )}
    </div>
  );
}

function Learning({ apiFetch }: Pick<FeatureScreenProps, "apiFetch">) {
  const [data, setData] = useState<{ results: LearningResult[]; learned: LearnedThresholds; useLearned: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const response = await apiFetch("/learning");
      setData((await response.json()) as typeof data);
      setError(null);
    } catch (e) {
      setError(message(e));
    }
  }, [apiFetch]);

  useEffect(() => {
    void load();
  }, [load]);

  const apply = async (kind: "drop" | "rise", value: number | null, from: string | null) => {
    try {
      await apiFetch("/learning/apply", { method: "POST", body: JSON.stringify({ kind, value, from }) });
      await load();
    } catch (e) {
      setError(message(e));
    }
  };

  return (
    <section className="panel">
      <h3 className="settings-group">記録からの基準(自分)</h3>
      <p className="note">
        症状ごとに、記録が10回たまると計算します。ある変化量以上の時間と、そうでない時間で、症状が始まった割合を比べ、
        変化があった時間に3回以上始まっていて、割合が2倍以上になる最小の値を候補にします。反映した値は、上の「記録からの基準を使う」をオンにしたときに使います。
      </p>
      {error && <p className="setting__message">{error}</p>}
      {!data && !error && <p className="note">計算中…</p>}
      {data && (
        <>
          <p className="weather-learn__applied">
            反映中: 下降 {data.learned.drop === null ? "なし" : `${formatChange(-data.learned.drop)}hPa(${data.learned.dropFrom ?? "—"})`}
            {data.learned.drop !== null && (
              <button type="button" className="button--secondary button--small" onClick={() => void apply("drop", null, null)}>
                解除
              </button>
            )}
            ・上昇 {data.learned.rise === null ? "なし" : `${formatChange(data.learned.rise)}hPa(${data.learned.riseFrom ?? "—"})`}
            {data.learned.rise !== null && (
              <button type="button" className="button--secondary button--small" onClick={() => void apply("rise", null, null)}>
                解除
              </button>
            )}
          </p>
          {!data.useLearned && (data.learned.drop !== null || data.learned.rise !== null) && (
            <p className="note">いまは「記録からの基準を使う」がオフなので、判定には使っていません。</p>
          )}
          {data.results.map((r) => (
            <div key={r.symptomId} className="weather-learn">
              <p className="weather-learn__name">{r.label}</p>
              {r.candidates.length === 0 ? (
                <p className="note">
                  記録 {r.records}回(あと{Math.max(0, r.required - r.records)}回で計算します)
                </p>
              ) : (
                <>
                  <p className="note">気圧の値がそろっている記録: {r.records}回</p>
                  {r.candidates.map((c) => (
                    <Candidate key={c.kind} candidate={c} label={r.label} learned={data.learned} onApply={(k, v, f) => void apply(k, v, f)} />
                  ))}
                </>
              )}
            </div>
          ))}
        </>
      )}
    </section>
  );
}

export function SettingsPanel({ apiFetch, feature }: FeatureScreenProps) {
  return (
    <div data-feature={feature.id}>
      <SymptomEditor apiFetch={apiFetch} />
      <Learning apiFetch={apiFetch} />
      <section className="panel">
        <h3 className="settings-group">地点</h3>
        <p className="note">地点の登録・名前・並び順は、地点の管理で変えられます(夫婦共通)。</p>
        <Link href={`/${feature.id}/places/`}>地点の管理を開く ›</Link>
      </section>
      <section className="panel">
        <h3 className="settings-group">キャラクター</h3>
        <p className="note">気圧の画面の吹き出しの横に出す画像は、アイコンの設定で登録できます(夫婦共通)。登録しないときは、雲の絵が出ます。</p>
        <Link href="/settings/icons/">アイコンの設定を開く ›</Link>
      </section>
    </div>
  );
}
