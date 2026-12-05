/**
 * 食品を探す画面の「マイメニュー」タブ(13-3・13-13)。家族で共有する。
 * - メニューグループ: 何品かをまとめて記録するテンプレート(例: プロテイン、トレーニング時のドリンク一式)。押すと中身を選んでまとめて記録する。
 * - マイメニュー・レシピ: 家族が作った食品(手入力でカロリー・PFC を決めたもの、食材を組み合わせたレシピ)。押すと1品として記録する。
 * 作る・直すは、ここから(手入力はこの画面の中で、レシピとグループは専用の画面で)。
 */
import { useCallback, useEffect, useState } from "react";
import { navigate, type FeatureScreenProps } from "../../../core/web/feature-api";
import { sumPortions } from "../shared/nutrition";
import type { Food, MenuGroup, MyMenus } from "../shared/types";
import { FoodForm } from "./FoodForm";
import { FoodRow } from "./FoodRow";
import { errorText, kcal } from "./format";

export function recipeHref(featureId: string, id: number | null, back: string): string {
  return `/${featureId}/recipe/?${id ? `id=${id}&` : ""}back=${encodeURIComponent(back)}`;
}

export function groupHref(featureId: string, id: number | null, back: string): string {
  return `/${featureId}/group/?${id ? `id=${id}&` : ""}back=${encodeURIComponent(back)}`;
}

export function MyMenuTab({
  apiFetch,
  featureId,
  backHref,
  editable = true,
  onPickFood,
  onPickGroup,
}: Pick<FeatureScreenProps, "apiFetch"> & {
  featureId: string;
  /** false なら、レシピ・グループを作る・直すボタンを出さない(材料を選んでいる途中で、画面を離れないように) */
  editable?: boolean;
  /** レシピ・グループの画面から戻る先(この画面) */
  backHref: string;
  onPickFood(food: Food): void;
  /** 渡さなければ、メニューグループは出さない(レシピの材料を選ぶときなど) */
  onPickGroup?(group: MenuGroup): void;
}) {
  const [data, setData] = useState<MyMenus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Food | "new" | null>(null);

  const load = useCallback(async () => {
    try {
      const response = await apiFetch("/my");
      setData((await response.json()) as MyMenus);
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, [apiFetch]);

  useEffect(() => {
    void load();
  }, [load]);

  if (editing) {
    return (
      <FoodForm
        apiFetch={apiFetch}
        food={editing === "new" ? undefined : editing}
        onCancel={() => setEditing(null)}
        onDeleted={() => {
          setEditing(null);
          void load();
        }}
        onSaved={(food) => {
          setEditing(null);
          if (editing === "new") onPickFood(food);
          else void load();
        }}
      />
    );
  }

  return (
    <div className="meal-my">
      <div className="meal-my__create">
        <button type="button" className="button--secondary button--small" onClick={() => setEditing("new")}>
          ＋ マイメニュー
        </button>
        {editable && (
          <button type="button" className="button--secondary button--small" onClick={() => navigate(recipeHref(featureId, null, backHref))}>
            ＋ レシピ(食材の組み合わせ)
          </button>
        )}
        {editable && onPickGroup && (
          <button type="button" className="button--secondary button--small" onClick={() => navigate(groupHref(featureId, null, backHref))}>
            ＋ メニューグループ
          </button>
        )}
      </div>
      {error && <p className="message message--error">{error}</p>}
      {!data && !error && <p className="note">読み込み中…</p>}

      {data && onPickGroup && data.groups.length > 0 && (
        <section aria-label="メニューグループ">
          <h3 className="meal-label">メニューグループ</h3>
          <ul className="meal-foods">
            {data.groups.map((g) => (
              <li key={g.id} className="meal-food-row meal-food-row--edit">
                <button type="button" className="meal-food" onClick={() => onPickGroup(g)}>
                  <span className="meal-food__main">
                    <span className="meal-food__name">{g.name}</span>
                    <span className="meal-food__sub">
                      {g.items.length}品 ・ {g.items.map((i) => i.food.name).join("、")}
                    </span>
                  </span>
                  <span className="meal-food__kcal">{kcal(sumPortions(g.items).kcal)} kcal</span>
                </button>
                <button
                  type="button"
                  className="meal-food-row__edit"
                  aria-label={`${g.name}を編集`}
                  onClick={() => navigate(groupHref(featureId, g.id, backHref))}
                >
                  編集
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {data && (
        <section aria-label="マイメニュー・レシピ">
          <h3 className="meal-label">マイメニュー・レシピ</h3>
          {data.foods.length === 0 ? (
            <p className="note">まだありません。上のボタンで作るか、検索の「手入力で登録」で作ったものがここに並びます。</p>
          ) : (
            <ul className="meal-foods">
              {data.foods.map((f) => (
                <FoodRow
                  key={f.id}
                  food={f}
                  onPick={() => onPickFood(f)}
                  onEdit={editable ? () => (f.kind === "recipe" ? navigate(recipeHref(featureId, f.id, backHref)) : setEditing(f)) : undefined}
                />
              ))}
            </ul>
          )}
        </section>
      )}
      {data && onPickGroup && data.groups.length === 0 && (
        <p className="note">
          メニューグループは、よく一緒に食べる何品かをまとめて記録できるテンプレートです。上のボタンか、1日の画面の「まとめて操作」で選んだ記録から作れます。
        </p>
      )}
    </div>
  );
}
