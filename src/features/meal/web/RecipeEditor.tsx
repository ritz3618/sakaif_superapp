/**
 * レシピ(食材を組み合わせた自分のメニュー。13-3・13-13)の画面(/<機能ID>/recipe/?id=&back=)。
 * 材料と量(g が分かる食品は g)を入れ、何食分かで割った1食分の値を、ひとつの食品として保存する(家族で共有)。
 * 直しても、これまでの記録は変わらない(記録は、記録した時点の値の写しを持つ)。
 */
import { useEffect, useState } from "react";
import { navigate, useBackLink, type FeatureScreenProps } from "../../../core/web/feature-api";
import { recipePerServing, SERVINGS_MAX, SERVINGS_MIN, sumPortions } from "../shared/nutrition";
import type { PortionItem, RecipeDetail } from "../shared/types";
import { PortionSources } from "./AddFood";
import { NutrientRows } from "./EntryDetail";
import { errorText, kcal, queryId, queryParam } from "./format";
import { PortionList } from "./PortionList";
import { gramText } from "./RatioPicker";
import { rememberedPerson } from "./useDay";

export function RecipeEditor({ apiFetch, featureId }: Pick<FeatureScreenProps, "apiFetch"> & { featureId: string }) {
  const id = queryId("id");
  const back = queryParam("back") ?? `/${featureId}/`;
  useBackLink({ href: back });
  const [loaded, setLoaded] = useState(id === null);
  const [name, setName] = useState("");
  const [servings, setServings] = useState(1);
  const [items, setItems] = useState<PortionItem[]>([]);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (id === null) return;
    void (async () => {
      try {
        const response = await apiFetch(`/recipes/${id}`);
        const recipe = (await response.json()) as RecipeDetail;
        setName(recipe.food.name);
        setServings(recipe.servings);
        setItems(recipe.items);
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
      addLabel="材料を追加"
      picking={picking}
      onChange={setItems}
      onPicking={setPicking}
    />
  );
  if (picking) return list;
  if (!loaded) return error ? <p className="message message--error">{error}</p> : <p className="message">読み込み中…</p>;

  const perServing = recipePerServing(items, servings);
  const total = sumPortions(items);
  const save = async () => {
    setBusy(true);
    try {
      await apiFetch(id ? `/recipes/${id}` : "/recipes", {
        method: id ? "PUT" : "POST",
        body: JSON.stringify({ name, servings, items: items.map((i) => ({ foodId: i.food.id, ratio: i.ratio })) }),
      });
      navigate(back);
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!id || !window.confirm(`レシピ「${name}」を消しますか?(これまでの記録は残ります)`)) return;
    setBusy(true);
    try {
      await apiFetch(`/foods/${id}`, { method: "DELETE" });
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
        <h2>{id ? "レシピを直す" : "レシピを作る"}</h2>
      </div>
      <section className="panel">
        <label className="meal-field">
          <span>名前</span>
          <input type="text" value={name} maxLength={60} placeholder="例: 鶏むねの照り焼き丼" onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="meal-servings">
          <span className="meal-label">何食分</span>
          <button type="button" className="button--secondary button--small" aria-label="1食分へらす" disabled={servings <= SERVINGS_MIN} onClick={() => setServings(Math.max(SERVINGS_MIN, servings - 1))}>
            −
          </button>
          <strong>{servings}食分</strong>
          <button type="button" className="button--secondary button--small" aria-label="1食分ふやす" disabled={servings >= SERVINGS_MAX} onClick={() => setServings(Math.min(SERVINGS_MAX, servings + 1))}>
            ＋
          </button>
        </div>
        <p className="note">材料は、作った全体の量で入れてください。1食分の値は、合計を何食分で割って出します。</p>
      </section>
      <section className="panel">
        <h3 className="meal-label">材料</h3>
        {list}
      </section>
      <section className="panel meal-menu">
        <h3 className="meal-label">
          1食分{perServing.grams !== null ? `(約${gramText(perServing.grams)}g)` : ""}
        </h3>
        <NutrientRows value={perServing.nutrients} />
        {servings > 1 && <p className="note">全体で {kcal(total.kcal)} kcal</p>}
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
