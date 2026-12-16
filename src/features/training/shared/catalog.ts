/**
 * 本人の種目の一覧(2026-12-16。ユーザー決定)。決まっている種目に、本人の変更を重ねる。
 * - 本人が足した種目(人ごと)
 * - 種目の部位の変更(初期値は、いちばん効く下の部位)
 * - 部位ごとの表示・非表示(上の部位ごと、下の部位ごと)
 * 画面とサーバーの両方で使う(計算だけ。テストで確かめる)。
 */
import {
  CUSTOM_DEFAULTS,
  DEFAULT_SHOWN,
  EXERCISES,
  MAJOR_PARTS,
  parsePartKey,
  SUB_PARTS,
  type Exercise,
  type MajorPartId,
  type RecordMethod,
  type SubPart,
} from "./exercises";

export interface CustomExerciseData {
  /** 「u_<番号>」 */
  id: string;
  name: string;
  part: string;
  method: RecordMethod;
  bodyFactor: number | null;
}

export interface CatalogData {
  custom: CustomExerciseData[];
  /** 種目の ID → 本人が選んだ部位のキー */
  overrides: Record<string, string>;
  /** 出さない部位。上の部位は「m:<ID>」、下の部位はそのキー */
  hidden: string[];
}

export const EMPTY_CATALOG_DATA: CatalogData = { custom: [], overrides: {}, hidden: [] };

/** 出さない上の部位のキー(下の部位の「部位全体」の項目と ID が同じなので、印を付けて分ける) */
export const hiddenMajorKey = (major: MajorPartId) => `m:${major}`;

export interface Catalog {
  data: CatalogData;
  /** 決まっている種目(本人の部位の変更を入れたもの)と、本人が足した種目 */
  exercises: readonly Exercise[];
  find(id: string): Exercise | undefined;
  /** 決まっている種目の、部位の初期値(本人が足した種目は undefined) */
  defaultPart(id: string): string | undefined;
  /** 上の部位の下の部位(決まっているもの、本人が足したもの の順) */
  subParts(major: MajorPartId): SubPart[];
  isMajorHidden(major: MajorPartId): boolean;
  /** その下の部位(または、その上の部位)を出さないか */
  isHidden(partKey: string): boolean;
  /** 上の部位の、出す種目すべて(下の部位の順) */
  exercisesOf(major: MajorPartId): Exercise[];
  /** 上の部位の、標準で出す種目(初期値の順のあとに、本人が足した種目) */
  shownOf(major: MajorPartId): Exercise[];
}

export function customExercise(c: CustomExerciseData): Exercise {
  return {
    id: c.id,
    name: c.name,
    part: c.part,
    method: c.method,
    ...(c.bodyFactor !== null ? { bodyFactor: c.bodyFactor } : {}),
    reps: CUSTOM_DEFAULTS.reps,
    restSeconds: CUSTOM_DEFAULTS.restSeconds,
    custom: true,
  };
}

export function buildCatalog(data: CatalogData): Catalog {
  const builtin = EXERCISES.map((e) => {
    const part = data.overrides[e.id];
    return part && parsePartKey(part) ? { ...e, part: parsePartKey(part)!.id } : e;
  });
  const custom = data.custom.map(customExercise);
  const exercises = [...builtin, ...custom];
  const byId = new Map(exercises.map((e) => [e.id, e]));
  const hidden = new Set(data.hidden);
  const majorOf = (key: string) => parsePartKey(key)?.major ?? null;

  const subParts = (major: MajorPartId): SubPart[] => {
    const fixed = SUB_PARTS.filter((p) => p.major === major);
    const extra = new Map<string, SubPart>();
    for (const e of exercises) {
      const p = parsePartKey(e.part);
      if (p && p.major === major && !fixed.some((f) => f.id === p.id)) extra.set(p.id, p);
    }
    return [...fixed, ...[...extra.values()].sort((a, b) => a.label.localeCompare(b.label, "ja"))];
  };
  const isMajorHidden = (major: MajorPartId) => hidden.has(hiddenMajorKey(major));
  const isHidden = (key: string) => {
    const major = majorOf(key);
    return major === null || isMajorHidden(major) || hidden.has(parsePartKey(key)!.id);
  };
  const exercisesOf = (major: MajorPartId) => {
    const order = subParts(major).map((p) => p.id);
    return exercises
      .filter((e) => majorOf(e.part) === major && !isHidden(e.part))
      .map((e, i) => ({ e, i }))
      .sort((a, b) => order.indexOf(parsePartKey(a.e.part)!.id) - order.indexOf(parsePartKey(b.e.part)!.id) || a.i - b.i)
      .map(({ e }) => e);
  };
  const shownOf = (major: MajorPartId) => {
    const visible = exercisesOf(major);
    const fromDefault = DEFAULT_SHOWN.map((id) => visible.find((e) => e.id === id)).filter((e): e is Exercise => !!e);
    return [...fromDefault, ...visible.filter((e) => e.custom)];
  };

  return {
    data,
    exercises,
    find: (id) => byId.get(id),
    defaultPart: (id) => EXERCISES.find((e) => e.id === id)?.part,
    subParts,
    isMajorHidden,
    isHidden,
    exercisesOf,
    shownOf,
  };
}

/** 決まっている種目と同じ形の部位だけの一覧(本人の変更なし)。サーバーが本人の分を読む前などに使う */
export const DEFAULT_CATALOG = buildCatalog(EMPTY_CATALOG_DATA);

/** 出す上の部位(この順) */
export function visibleMajors(catalog: Catalog): MajorPartId[] {
  return MAJOR_PARTS.map((p) => p.id).filter((id) => !catalog.isMajorHidden(id));
}
