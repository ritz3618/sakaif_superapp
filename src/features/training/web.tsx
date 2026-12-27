/**
 * 筋トレ記録の画面(2026-12-16。段階1の最初の形)。
 *   /<機能ID>/                         ホーム(カレンダーと負荷量)
 *   /<機能ID>/day/<日付>/               その日
 *   /<機能ID>/day/<日付>/select/        種目の選択
 *   /<機能ID>/day/<日付>/ex/<種目ID>/    種目(セットの入力)
 *   /<機能ID>/day/<日付>/add/           種目を追加(2026-12-16)
 *   /<機能ID>/history/?month=YYYY-MM    部位ごとのカレンダー(2026-12-16)
 *   /<機能ID>/analysis/                 分析(期分け・指標・筋力低下・散布図。2026-12-17)
 *   /<機能ID>/photos/                   定点写真(2026-12-17)
 *   /<機能ID>/go/today/                  ウィジェットの押し先。今日の種目の選択に置き換える(2026-12-19)
 * 家族が2人以上いれば、上に記録する人のタブを出す(2026-12-19。最初は本人。定点写真は本人だけ)。右端に今日のトレーニング時間(2026-12-27)。
 * 設定画面には、部位の表示・自分で足した種目・過去の記録の取り込みを足す(SettingsPanel)。
 */
import { useMemo, type ReactNode } from "react";
import { jstDate } from "../../core/shared/time";
import { useBackLink, type FeatureScreenProps } from "../../core/web/feature-api";
import { AddExerciseView } from "./web/AddExerciseView";
import { AnalysisView } from "./web/AnalysisView";
import { PhotosView } from "./web/PhotosView";
import { DayView } from "./web/DayView";
import { ExerciseView } from "./web/ExerciseView";
import { HistoryView } from "./web/HistoryView";
import { GoView } from "./web/GoView";
import { HomeView } from "./web/HomeView";
import { withChangeNotice } from "./web/changes";
import { apiFetchFor, useTrainingPerson } from "./web/person";
import { PersonTabs } from "./web/PersonTabs";
import { SelectView } from "./web/SelectView";
import "./web/training.css";

const DAY = /^\/day\/(\d{4}-\d{2}-\d{2})\/(?:(select|add)\/|ex\/([a-z0-9_]+)\/)?$/;

export { SettingsPanel } from "./web/SettingsPanel";

export default function TrainingScreen({ apiFetch: ownFetch, feature, subPath }: FeatureScreenProps) {
  const { family, selected, current } = useTrainingPerson(ownFetch);
  const apiFetch = useMemo(() => withChangeNotice(apiFetchFor(ownFetch, selected)), [ownFetch, selected]);
  const isPhotos = subPath === "/photos/";
  const tabs = !isPhotos && family && family.length >= 2;
  // 人を切り替えたら、画面を作り直す(読み込んだ記録・入力中の値を、前の人の分のまま使わない)
  const wrap = (screen: ReactNode) => (
    <div className={tabs ? "training-root training-root--tabs" : "training-root"}>
      {tabs && <PersonTabs family={family} current={current} apiFetch={apiFetch} />}
      <div key={selected ?? "self"}>{screen}</div>
    </div>
  );
  return wrap(<Screen apiFetch={apiFetch} ownFetch={ownFetch} featureId={feature.id} subPath={subPath} />);
}

function Screen({
  apiFetch,
  ownFetch,
  featureId,
  subPath,
}: {
  apiFetch: FeatureScreenProps["apiFetch"];
  ownFetch: FeatureScreenProps["apiFetch"];
  featureId: string;
  subPath: string;
}) {
  const feature = { id: featureId };
  const match = DAY.exec(subPath);
  const date = match?.[1] ?? null;
  const isSelect = match?.[2] === "select";
  const isAdd = match?.[2] === "add";
  const exerciseId = match?.[3] ?? null;
  const isHistory = subPath === "/history/";
  // 種目と種目の選択からは、その日の画面へ戻る
  useBackLink(
    date && isAdd
      ? { href: `/${feature.id}/day/${date}/select/`, label: "種目の選択" }
      : date && (isSelect || exerciseId)
        ? { href: `/${feature.id}/day/${date}/`, label: "その日" }
        : null,
  );

  // ウィジェットのボタン(2026-12-19): 押したときに行き先を調べて、その画面に置き換える
  if (subPath === "/go/today/") return <GoView apiFetch={ownFetch} featureId={featureId} />;
  if (subPath === "/analysis/") return <AnalysisView apiFetch={apiFetch} featureId={feature.id} />;
  if (subPath === "/photos/") return <PhotosView apiFetch={ownFetch} featureId={feature.id} today={jstDate(new Date())} />;

  if (isHistory) {
    const month = new URLSearchParams(window.location.search).get("month");
    return <HistoryView apiFetch={apiFetch} featureId={feature.id} initialMonth={month && /^\d{4}-\d{2}$/.test(month) ? month : null} />;
  }

  if (!date) return <HomeView apiFetch={apiFetch} featureId={feature.id} />;
  if (isAdd) return <AddExerciseView apiFetch={apiFetch} featureId={feature.id} date={date} />;
  if (isSelect) return <SelectView apiFetch={apiFetch} featureId={feature.id} date={date} />;
  if (exerciseId) return <ExerciseView key={`${date}/${exerciseId}`} apiFetch={apiFetch} date={date} today={jstDate(new Date())} exerciseId={exerciseId} />;
  return <DayView apiFetch={apiFetch} featureId={feature.id} date={date} today={jstDate(new Date())} />;
}
