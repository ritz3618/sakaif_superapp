/**
 * 食事記録の設定画面に足す欄: 記録する人(13-2)。
 * - ログインする家族は自動で並ぶ。子などログインしない人は、ここで追加する(権限の差は無い)。
 * - 名前の変更と、間食の枠(朝食と昼食の間・昼食と夕食の間)のオンオフは人ごと(13-10)。
 * ほかのアプリから使う合言葉(体重のショートカット・Claude のコネクタ。手順5・6)。
 * あわせて、使っている外部のデータの出典を並べる(Open Food Facts は、設定などの画面にも出典とライセンスのリンクを求めている)。
 */
import { useCallback, useEffect, useState } from "react";
import type { FeatureScreenProps } from "../../../core/web/feature-api";
import type { Person } from "../shared/types";
import { KALORI_SOURCE, MEXT_SOURCE } from "../shared/sources";
import { errorText } from "./format";
import { OffSourceLine } from "./SourceNote";
import { AccessKeys } from "./AccessKeys";
import { HealthSync } from "./HealthSync";

export function SettingsPanel({ apiFetch, feature }: FeatureScreenProps) {
  const [people, setPeople] = useState<Person[] | null>(null);
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);

  const call = useCallback(
    async (path: string, init?: RequestInit) => {
      try {
        const response = await apiFetch(path, init);
        const next = (await response.json()) as Person[];
        setPeople(next);
        setDrafts(Object.fromEntries(next.map((p) => [p.id, p.name])));
        setError(null);
        return true;
      } catch (e) {
        setError(errorText(e));
        return false;
      }
    },
    [apiFetch],
  );

  useEffect(() => {
    void call("/people");
  }, [call]);

  const patch = (id: number, change: Partial<Pick<Person, "name" | "snackAm" | "snackPm">>) =>
    call(`/people/${id}`, { method: "PATCH", body: JSON.stringify(change) });

  return (
    <section className="panel">
      <h3 className="settings-group">記録する人</h3>
      <p className="note">
        家族のだれの記録でも、タブを切り替えて記録・編集できます。ログインする人は自動で並びます。子など、ログインしない人はここで追加します。
      </p>
      {!people && !error && <p className="note">読み込み中…</p>}
      <ul className="meal-people">
        {people?.map((p) => (
          <li key={p.id} className="meal-person">
            <div className="meal-person__row">
              <input
                type="text"
                aria-label="名前"
                value={drafts[p.id] ?? ""}
                maxLength={12}
                onChange={(e) => setDrafts((d) => ({ ...d, [p.id]: e.target.value }))}
              />
              <button
                type="button"
                className="button--secondary button--small"
                disabled={!drafts[p.id]?.trim() || drafts[p.id] === p.name}
                onClick={() => void patch(p.id, { name: drafts[p.id] ?? "" })}
              >
                名前を保存
              </button>
              {p.isSelf && <span className="meal-person__self">自分</span>}
              {!p.hasLogin && (
                <button
                  type="button"
                  className="button--secondary button--small meal-danger"
                  onClick={() => {
                    if (window.confirm(`「${p.name}」を一覧から外しますか?(これまでの記録は残ります)`)) {
                      void call(`/people/${p.id}`, { method: "DELETE" });
                    }
                  }}
                >
                  外す
                </button>
              )}
            </div>
            <label className="meal-person__flag">
              <input type="checkbox" checked={p.snackAm} onChange={(e) => void patch(p.id, { snackAm: e.target.checked })} />
              朝食と昼食の間の間食の枠を出す
            </label>
            <label className="meal-person__flag">
              <input type="checkbox" checked={p.snackPm} onChange={(e) => void patch(p.id, { snackPm: e.target.checked })} />
              昼食と夕食の間の間食の枠を出す
            </label>
          </li>
        ))}
      </ul>
      <div className="meal-person__row">
        <input type="text" placeholder="追加する人の名前" value={name} maxLength={12} onChange={(e) => setName(e.target.value)} />
        <button
          type="button"
          className="button--small"
          disabled={!name.trim()}
          onClick={async () => {
            if (await call("/people", { method: "POST", body: JSON.stringify({ name }) })) setName("");
          }}
        >
          追加
        </button>
      </div>
      {error && <p className="message message--error">{error}</p>}
      <AccessKeys apiFetch={apiFetch} featureId={feature.id} />
      <HealthSync apiFetch={apiFetch} featureId={feature.id} />
      <h3 className="settings-group">データの出典</h3>
      <div className="meal-sources">
        <p>
          食品成分表:{" "}
          <a href={MEXT_SOURCE.url} target="_blank" rel="noopener noreferrer">
            {MEXT_SOURCE.title}
          </a>
          {MEXT_SOURCE.note}
        </p>
        <p>
          外食・コンビニの商品:{" "}
          <a href={KALORI_SOURCE.url} target="_blank" rel="noopener noreferrer">
            {KALORI_SOURCE.title}
          </a>
        </p>
        <OffSourceLine prefix="バーコードの商品" />
      </div>
    </section>
  );
}
