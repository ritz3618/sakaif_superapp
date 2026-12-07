/**
 * 食事記録の画面。要件は引き継ぎメモの13節(13-10 が実装前の決定)。
 *   /<機能ID>/?date=&person=   1日の画面(人のタブ・日付・目標に対する摂取量・食事区分ごとの記録)
 *   /<機能ID>/add/?person=&date=&slot=   食品を探して記録する
 *   /<機能ID>/entry/<id>/      記録の詳細(量・時間・備考・出典・削除)
 *   /<機能ID>/goal/?person=    目標
 *   /<機能ID>/recipe/?id=&back=   レシピ(食材の組み合わせ)を作る・直す
 *   /<機能ID>/group/?id=&back=    メニューグループを作る・直す
 *   /<機能ID>/weight/?person=&back=   体重とグラフ(手順5)
 * 設定画面には、記録する人の一覧(SettingsPanel)を足す。
 */
import { useCallback, useState } from "react";
import type { FeatureScreenProps } from "../../core/web/feature-api";
import { AddFood } from "./web/AddFood";
import { DayView, dayHref } from "./web/DayView";
import { EntryDetail } from "./web/EntryDetail";
import { queryId, queryParam } from "./web/format";
import { GoalEditor } from "./web/GoalEditor";
import { GroupEditor } from "./web/GroupEditor";
import { RecipeEditor } from "./web/RecipeEditor";
import { WeightScreen } from "./web/WeightScreen";
import { rememberedPerson, storeDay, useDay } from "./web/useDay";
import "./web/meal.css";

export { SettingsPanel } from "./web/SettingsPanel";

function Day({ apiFetch, feature }: FeatureScreenProps) {
  const [date, setDate] = useState<string | null>(() => queryParam("date"));
  const [personId, setPersonId] = useState<number | null>(() => queryId("person") ?? rememberedPerson());
  const { state, error, apply } = useDay(apiFetch, date, personId);

  // 日付と人は URL にも書く(記録の詳細から戻ったときに、同じ画面に戻るように)。履歴は増やさない
  const move = useCallback(
    (nextDate: string, nextPerson: number) => {
      setDate(nextDate);
      setPersonId(nextPerson);
      window.history.replaceState(null, "", dayHref(feature.id, nextDate, nextPerson));
    },
    [feature.id],
  );

  if (!state) return error ? <p className="message message--error">{error}</p> : <p className="message">読み込み中…</p>;
  return (
    <DayView
      apiFetch={apiFetch}
      key={`${state.date}-${state.personId}`}
      onChanged={apply}
      state={state}
      featureId={feature.id}
      error={error}
      onSelectPerson={(id) => move(state.date, id)}
      onDate={(d) => move(d, state.personId)}
    />
  );
}

export default function MealScreen(props: FeatureScreenProps) {
  const { subPath, apiFetch, feature } = props;
  if (subPath.startsWith("/add")) return <AddFood apiFetch={apiFetch} featureId={feature.id} onAdded={storeDay} />;
  if (subPath.startsWith("/goal")) return <GoalEditor apiFetch={apiFetch} featureId={feature.id} />;
  if (subPath.startsWith("/recipe")) return <RecipeEditor key={window.location.search} apiFetch={apiFetch} featureId={feature.id} />;
  if (subPath.startsWith("/weight")) return <WeightScreen key={window.location.search} apiFetch={apiFetch} featureId={feature.id} />;
  if (subPath.startsWith("/group")) return <GroupEditor key={window.location.search} apiFetch={apiFetch} featureId={feature.id} />;
  const entry = /^\/entry\/(\d+)/.exec(subPath);
  if (entry) return <EntryDetail apiFetch={apiFetch} featureId={feature.id} entryId={Number(entry[1])} onChanged={storeDay} />;
  return <Day key={window.location.search} {...props} />;
}
