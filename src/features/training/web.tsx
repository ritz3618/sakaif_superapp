/**
 * 筋トレ記録の画面(2026-12-16。段階1の最初の形)。
 *   /<機能ID>/                         ホーム(カレンダーと負荷量)
 *   /<機能ID>/day/<日付>/               その日
 *   /<機能ID>/day/<日付>/select/        種目の選択
 *   /<機能ID>/day/<日付>/ex/<種目ID>/    種目(セットの入力)
 */
import { jstDate } from "../../core/shared/time";
import { useBackLink, type FeatureScreenProps } from "../../core/web/feature-api";
import { DayView } from "./web/DayView";
import { ExerciseView } from "./web/ExerciseView";
import { HomeView } from "./web/HomeView";
import { SelectView } from "./web/SelectView";
import "./web/training.css";

const DAY = /^\/day\/(\d{4}-\d{2}-\d{2})\/(?:(select)\/|ex\/([a-z0-9_]+)\/)?$/;

export default function TrainingScreen({ apiFetch, feature, subPath }: FeatureScreenProps) {
  const match = DAY.exec(subPath);
  const date = match?.[1] ?? null;
  const isSelect = match?.[2] === "select";
  const exerciseId = match?.[3] ?? null;
  // 種目と種目の選択からは、その日の画面へ戻る
  useBackLink(date && (isSelect || exerciseId) ? { href: `/${feature.id}/day/${date}/`, label: "その日" } : null);

  if (!date) return <HomeView apiFetch={apiFetch} featureId={feature.id} />;
  if (isSelect) return <SelectView apiFetch={apiFetch} featureId={feature.id} date={date} />;
  if (exerciseId) return <ExerciseView key={`${date}/${exerciseId}`} apiFetch={apiFetch} date={date} exerciseId={exerciseId} />;
  return <DayView apiFetch={apiFetch} featureId={feature.id} date={date} today={jstDate(new Date())} />;
}
