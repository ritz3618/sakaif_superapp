/**
 * 食品を探す画面の「マイメニュー」タブ(13-3・13-13)。家族で共有する。
 * - メニューグループ: 何品かをまとめて記録するテンプレート(例: プロテイン、トレーニング時のドリンク一式)。押すと中身を選んでまとめて記録する。
 * - マイメニュー・レシピ: 家族が作った食品(手入力でカロリー・PFC を決めたもの、食材を組み合わせたレシピ)。押すと1品として記録する。
 * 作る・直すは、ここから(手入力はこの画面の中で、レシピとグループは専用の画面で)。
 * 2026-12-11(ユーザー指定): 上の探す欄(履歴・検索のタブと共通)に入れた語で絞る。右の「＋」で、ワンタップで記録する
 * (食品は基準量、メニューグループは中身を全部)。
 */
import { useCallback, useEffect, useState } from "react";
import { navigate, type FeatureScreenProps } from "../../../core/web/feature-api";
import { sumPortions } from "../shared/nutrition";
import { matchesSearch } from "../shared/search";
import type { Food, MenuGroup, MyMenus } from "../shared/types";
import { FoodForm } from "./FoodForm";
import { AddButton, FoodRow, type AddState } from "./FoodRow";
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
  query = "",
  onAddFood,
  onAddGroup,
  addState,
}: Pick<FeatureScreenProps, "apiFetch"> & {
  featureId: string;
  /** false なら、レシピ・グループを作る・直すボタンを出さない(材料を選んでいる途中で、画面を離れないように) */
  editable?: boolean;
  /** レシピ・グループの画面から戻る先(この画面) */
  backHref: string;
  onPickFood(food: Food): void;
  /** 渡さなければ、メニューグループは出さない(レシピの材料を選ぶときなど) */
  onPickGroup?(group: MenuGroup): void;
  /** 探す欄の語。名前(食品はブランドも、グループは中身の名前も)で絞る */
  query?: string;
  /** 渡すと、右に「＋」を出す(食品は基準量で、グループは中身を全部、すぐ記録する) */
  onAddFood?(food: Food): void;
  onAddGroup?(group: MenuGroup): void;
  /** 「＋」の状態(行の鍵: 食品は f+ID、グループは g+ID) */
  addState?(key: string): AddState;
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

  const q = query.trim();
  const groups = data ? data.groups.filter((g) => !q || matchesSearch(`${g.name} ${g.items.map((i) => i.food.name).join(" ")}`, q)) : [];
  const foods = data ? data.foods.filter((f) => !q || matchesSearch(`${f.name} ${f.brand ?? ""}`, q)) : [];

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

      {data && q && groups.length === 0 && foods.length === 0 && (
        <p className="note">マイメニューに「{q}」はありません。「検索」のタブで探せます。</p>
      )}

      {data && onPickGroup && groups.length > 0 && (
        <section aria-label="メニューグループ">
          <h3 className="meal-label">メニューグループ</h3>
          <ul className="meal-foods">
            {groups.map((g) => (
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
                {onAddGroup && <AddButton name={g.name} state={addState?.(`g${g.id}`)} onAdd={() => onAddGroup(g)} />}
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

      {data && !(q && foods.length === 0) && (
        <section aria-label="マイメニュー・レシピ">
          <h3 className="meal-label">マイメニュー・レシピ</h3>
          {data.foods.length === 0 ? (
            <p className="note">まだありません。上のボタンで作るか、検索の「手入力で登録」で作ったものがここに並びます。</p>
          ) : (
            <ul className="meal-foods">
              {foods.map((f) => (
                <FoodRow
                  key={f.id}
                  food={f}
                  onPick={() => onPickFood(f)}
                  onAdd={onAddFood ? () => onAddFood(f) : undefined}
                  addState={addState?.(`f${f.id}`)}
                  onEdit={editable ? () => (f.kind === "recipe" ? navigate(recipeHref(featureId, f.id, backHref)) : setEditing(f)) : undefined}
                />
              ))}
            </ul>
          )}
        </section>
      )}
      {data && onPickGroup && !q && data.groups.length === 0 && (
        <p className="note">
          メニューグループは、よく一緒に食べる何品かをまとめて記録できるテンプレートです。上のボタンか、1日の画面の「まとめて操作」で選んだ記録から作れます。
        </p>
      )}
    </div>
  );
}
