/**
 * メニューグループ(何品かをまとめて記録するテンプレート。13-3・13-13)の画面(/<機能ID>/group/?id=&back=)。
 * 名前と、中身の食品と量。家族で共有する。記録するときは、マイメニューのタブから選んで、品ごとに記録になる。
 */
import { useEffect, useState } from "react";
import { navigate, useBackLink, type FeatureScreenProps } from "../../../core/web/feature-api";
import { sumPortions } from "../shared/nutrition";
import type { MenuGroup, PortionItem } from "../shared/types";
import { PortionSources } from "./AddFood";
import { NutrientRows } from "./EntryDetail";
import { errorText, queryId, queryParam } from "./format";
import { PortionList } from "./PortionList";
import { rememberedPerson } from "./useDay";

export function GroupEditor({ apiFetch, featureId }: Pick<FeatureScreenProps, "apiFetch"> & { featureId: string }) {
  const id = queryId("id");
  const back = queryParam("back") ?? `/${featureId}/`;
  useBackLink({ href: back });
  const [loaded, setLoaded] = useState(id === null);
  const [name, setName] = useState("");
  const [items, setItems] = useState<PortionItem[]>([]);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (id === null) return;
    void (async () => {
      try {
        const response = await apiFetch(`/groups/${id}`);
        const group = (await response.json()) as MenuGroup;
        setName(group.name);
        setItems(group.items);
        setLoaded(true);
      } catch (e) {
        setError(errorText(e));
      }
    })();
  }, [apiFetch, id]);

  const list = (
    <PortionList
      apiFetch={apiFetch}
      featureId={featureId}
      items={items}
      personId={rememberedPerson()}
      addLabel="食品を追加"
      picking={picking}
      onChange={setItems}
      onPicking={setPicking}
    />
  );
  if (picking) return list;
  if (!loaded) return error ? <p className="message message--error">{error}</p> : <p className="message">読み込み中…</p>;

  const save = async () => {
    setBusy(true);
    try {
      await apiFetch(id ? `/groups/${id}` : "/groups", {
        method: id ? "PUT" : "POST",
        body: JSON.stringify({ name, items: items.map((i) => ({ foodId: i.food.id, ratio: i.ratio })) }),
      });
      navigate(back);
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!id || !window.confirm(`メニューグループ「${name}」を消しますか?(これまでの記録は残ります)`)) return;
    setBusy(true);
    try {
      await apiFetch(`/groups/${id}`, { method: "DELETE" });
      navigate(back);
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };

  return (
    <div className="meal-screen">
      <div className="meal-sheet-head">
        <button type="button" className="meal-close" aria-label="閉じる" onClick={() => navigate(back)}>
          ×
        </button>
        <h2>{id ? "メニューグループを直す" : "メニューグループを作る"}</h2>
      </div>
      <section className="panel">
        <label className="meal-field">
          <span>名前</span>
          <input type="text" value={name} maxLength={60} placeholder="例: トレーニング後" onChange={(e) => setName(e.target.value)} />
        </label>
      </section>
      <section className="panel">
        <h3 className="meal-label">中身</h3>
        {list}
      </section>
      <section className="panel meal-menu">
        <h3 className="meal-label">合計</h3>
        <NutrientRows value={sumPortions(items)} />
        <PortionSources items={items.map((i) => i.food)} />
      </section>
      {error && <p className="message message--error">{error}</p>}
      <div className="meal-actions">
        {id && (
          <button type="button" className="button--secondary meal-danger" disabled={busy} onClick={() => void remove()}>
            削除する
          </button>
        )}
        <button type="button" disabled={busy || !name.trim() || items.length === 0} onClick={() => void save()}>
          保存する
        </button>
      </div>
    </div>
  );
}
