/**
 * 本人の種目の一覧(2026-12-16。ユーザー決定)。決まっている種目に、本人の変更を重ねる。
 * - 本人が足した種目(人ごと)
 * - 種目の部位の変更(初期値は、いちばん効く下の部位)
 * - 上の部位ごとに、種目の選択を下の部位で区切って出すか(2026-12-16 ユーザー決定。PR #84 の「部位ごとの表示・非表示」から変えた。
 *   種目はいつもすべて出し、下の部位の札も付ける)
 * 画面とサーバーの両方で使う(計算だけ。テストで確かめる)。
 */
import {
  CUSTOM_DEFAULTS,
  DEFAULT_SHOWN,
  EXERCISES,
  MAJOR_PARTS,
  majorLabel,
  parsePartKey,
  SHOWN_MAX_PER_PART,
  mergeTargets,
  SUB_PARTS,
  targetKeysOf,
  type Exercise,
  type MajorPartId,
  type RecordMethod,
  type SubPart,
  type TargetOverrides,
  type TargetPrefs,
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
  /** 種目の選択を、下の部位で区切って出す上の部位 */
  grouped: MajorPartId[];
  /** 本人が選んだ、標準で出す種目(上の部位ごと、並び順のまま)。無い部位は初期値(前の形のデータには無い) */
  shown?: Partial<Record<MajorPartId, string[]>>;
  /** 本人が変えた部位の目標(2026-12-17 PR #93。無ければ初期値) */
  targets?: TargetOverrides;
  /** iPhone のウィジェットに出す部位(目標のキー。2026-12-19。無ければ自動で8つ) */
  widgetParts?: string[];
}

/** ウィジェットに出せる部位の数(2026-12-19 ユーザー決定「最大10、設定で選べる。8つが初期値」) */
export const WIDGET_PARTS_MAX = 10;
export const WIDGET_PARTS_AUTO = 8;

export const EMPTY_CATALOG_DATA: CatalogData = { custom: [], overrides: {}, grouped: [], shown: {} };

export interface Catalog {
  data: CatalogData;
  /** 決まっている種目(本人の部位の変更を入れたもの)と、本人が足した種目 */
  exercises: readonly Exercise[];
  find(id: string): Exercise | undefined;
  /** 決まっている種目の、部位の初期値(本人が足した種目は undefined) */
  defaultPart(id: string): string | undefined;
  /** 上の部位の下の部位(決まっているもの、本人が足したもの の順) */
  subParts(major: MajorPartId): SubPart[];
  /** 種目の選択を、下の部位で区切って出すか */
  isGrouped(major: MajorPartId): boolean;
  /** 上の部位の種目すべて(下の部位の順) */
  exercisesOf(major: MajorPartId): Exercise[];
  /** 上の部位の、標準で出す種目(本人が選んでいればその順。選んでいなければ初期値の順のあとに、本人が足した種目) */
  shownOf(major: MajorPartId): Exercise[];
  /** 標準で出す種目を、本人が選んでいるか */
  isShownCustom(major: MajorPartId): boolean;
  /** 部位の目標の設定(初期値に本人の変更を重ねたもの) */
  targetPrefs: TargetPrefs;
  /** 出す目標(上の部位の順。分けた部位は下の部位の順) */
  targets: readonly ResolvedTarget[];
}

/** 出す目標の1つ */
export interface ResolvedTarget {
  key: string;
  major: MajorPartId;
  /** 下の部位(上の部位全体なら null) */
  sub: SubPart | null;
  intervalDays: number;
  weeklySets: readonly [number, number];
}

/**
 * 出す目標の一覧。上の部位ごとに、全体・決まっている下の部位の順で、「出す」にしたもの(PR #94)。
 * 全体はその上の部位のすべての種目、下の部位はその下の部位の種目だけを数える。
 */
export function resolveTargets(prefs: TargetPrefs): ResolvedTarget[] {
  return MAJOR_PARTS.flatMap(({ id: major }) =>
    targetKeysOf(major).flatMap((key) => {
      const v = prefs.values[key];
      const sub = key === major ? null : SUB_PARTS.find((p) => p.id === key)!;
      return v?.on ? [{ key, major, sub, intervalDays: v.intervalDays, weeklySets: v.weeklySets }] : [];
    }),
  );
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
  const grouped = new Set(data.grouped);
  const majorOf = (key: string) => parsePartKey(key)?.major ?? null;
  const targetPrefs = mergeTargets(data.targets);

  const subParts = (major: MajorPartId): SubPart[] => {
    const fixed = SUB_PARTS.filter((p) => p.major === major);
    const extra = new Map<string, SubPart>();
    for (const e of exercises) {
      const p = parsePartKey(e.part);
      if (p && p.major === major && !fixed.some((f) => f.id === p.id)) extra.set(p.id, p);
    }
    return [...fixed, ...[...extra.values()].sort((a, b) => a.label.localeCompare(b.label, "ja"))];
  };
  const exercisesOf = (major: MajorPartId) => {
    const order = subParts(major).map((p) => p.id);
    return exercises
      .filter((e) => majorOf(e.part) === major)
      .map((e, i) => ({ e, i }))
      .sort((a, b) => order.indexOf(parsePartKey(a.e.part)!.id) - order.indexOf(parsePartKey(b.e.part)!.id) || a.i - b.i)
      .map(({ e }) => e);
  };
  const shownOf = (major: MajorPartId) => {
    const visible = exercisesOf(major);
    const chosen = data.shown?.[major];
    // 部位を変えて、ほかの上の部位に移った種目は出さない
    if (chosen) return chosen.map((id) => visible.find((e) => e.id === id)).filter((e): e is Exercise => !!e);
    const fromDefault = DEFAULT_SHOWN.map((id) => visible.find((e) => e.id === id)).filter((e): e is Exercise => !!e);
    return [...fromDefault, ...visible.filter((e) => e.custom)];
  };

  return {
    data,
    exercises,
    find: (id) => byId.get(id),
    defaultPart: (id) => EXERCISES.find((e) => e.id === id)?.part,
    subParts,
    isGrouped: (major) => grouped.has(major),
    exercisesOf,
    shownOf,
    isShownCustom: (major) => data.shown?.[major] !== undefined,
    targetPrefs,
    targets: resolveTargets(targetPrefs),
  };
}

/**
 * 標準で出す種目の、1つを出す・出さないを切り替えた一覧(2026-12-17。メモの決定「部位ごとに最大10まで」)。
 * 足すときは最後に置く。10を超えるときは null。
 */
export function toggleShown(catalog: Catalog, major: MajorPartId, exerciseId: string): string[] | null {
  const ids = catalog.shownOf(major).map((e) => e.id);
  if (ids.includes(exerciseId)) return ids.filter((id) => id !== exerciseId);
  if (ids.length >= SHOWN_MAX_PER_PART) return null;
  return [...ids, exerciseId];
}

/** 決まっている種目と同じ形の部位だけの一覧(本人の変更なし)。サーバーが本人の分を読む前などに使う */
export const DEFAULT_CATALOG = buildCatalog(EMPTY_CATALOG_DATA);

/**
 * 種目を下の部位ごとに分ける(下の部位の順。種目の無い下の部位は除く)。区切って出すときに使う。
 */
export function groupBySubPart(catalog: Catalog, major: MajorPartId, list: readonly Exercise[]): { part: SubPart; exercises: Exercise[] }[] {
  return catalog
    .subParts(major)
    .map((part) => ({ part, exercises: list.filter((e) => parsePartKey(e.part)?.id === part.id) }))
    .filter((g) => g.exercises.length > 0);
}

/** 上の部位(この順) */
export const ALL_MAJORS: readonly MajorPartId[] = MAJOR_PARTS.map((p) => p.id);

// ---- 部位の充電メーター(段階4。メモの決定「部位ごとに、週のセット数と前回からの日数を一覧で出す」) ----

export interface PartCharge {
  /** 上の部位(major)か、下の部位のキー */
  key: string;
  major: MajorPartId;
  /** 下の部位の名前(上の部位全体なら null) */
  subLabel: string | null;
  intervalDays: number;
  weeklySets: readonly [number, number];
  /** その日までの7日間のセット数 */
  sets7: number;
  /** 最後にやった日からの日数(記録が無ければ null) */
  daysSince: number | null;
  /** 最後にやった日(記録が無ければ null。通知で「新しくそろそろになったか」を見るのに使う) */
  lastDate: string | null;
  /** 間隔の目安を過ぎた(そろそろやる時期) */
  due: boolean;
}

/** 次にやる時期までの日数(0 以下は過ぎている)。記録が無ければ null */
export function daysLeft(c: Pick<PartCharge, "daysSince" | "intervalDays">): number | null {
  return c.daysSince === null ? null : c.intervalDays - c.daysSince;
}

/** 部位の状況の一言(「記録なし」「そろそろ」「あと2日」) */
export function chargeStatus(c: Pick<PartCharge, "daysSince" | "intervalDays" | "due">): string {
  const left = daysLeft(c);
  return left === null ? "記録なし" : c.due ? "そろそろ" : `あと${left}日`;
}

/**
 * 目立たせる度合い(2026-12-19 ユーザー決定「あと1日以下は塗りつぶして目立たせる。あと1日とそろそろは違う色」)。
 * due: そろそろ(記録なしも、やる時期なので同じ。Claude の判断)、soon: あと1日、null: それ以外
 */
export function chargeAlert(c: Pick<PartCharge, "daysSince" | "intervalDays" | "due">): "due" | "soon" | null {
  if (c.due) return "due";
  return daysLeft(c) === 1 ? "soon" : null;
}

/** 部位の名前(「胸」「肩(横)」) */
export function chargeLabel(c: Pick<PartCharge, "major" | "subLabel">): string {
  return c.subLabel ? `${majorLabel(c.major)}(${c.subLabel})` : majorLabel(c.major);
}

const dayNumber = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86_400_000;

/**
 * 出す目標(catalog.targets)ごとに、7日間のセット数と、最後にやった日からの日数を出す。
 * 週は「その日までの7日間」で数える(曜日で切ると週の初めに毎回 0 になるため。Claude の判断 2026-12-17)。
 * 種目は、本人が変えた部位で数える。
 */
/** 目標のある部位に入る種目か(本人が変えた部位で見る) */
function inTarget(t: ResolvedTarget, e: Exercise): boolean {
  const p = parsePartKey(e.part);
  if (!p) return false;
  return t.sub ? p.id === t.sub.id : p.major === t.major;
}

export interface WeeklySeries {
  key: string;
  label: string;
  /** 週のセット数の目安(無ければ空。「すべて」のとき) */
  weeklySets: readonly [number, number] | null;
  values: number[];
}

/**
 * 週のセット数のグラフ(段階4)の系列。「すべて」は全部のセット数、上の部位は、その部位の目標(catalog.targets)ごと。
 * 目標の無い上の部位は、その部位の全部のセット数。
 */
export function weeklySeries(catalog: Catalog, weeks: readonly { sets: Readonly<Record<string, number>> }[], tab: MajorPartId | "all"): WeeklySeries[] {
  const sum = (pick: (e: Exercise) => boolean) =>
    weeks.map((w) => Object.entries(w.sets).reduce((acc, [id, n]) => {
      const e = catalog.find(id);
      return e && pick(e) ? acc + n : acc;
    }, 0));
  if (tab === "all") return [{ key: "all", label: "すべての部位", weeklySets: null, values: weeks.map((w) => Object.values(w.sets).reduce((a, n) => a + n, 0)) }];
  const targets = catalog.targets.filter((t) => t.major === tab);
  if (targets.length === 0) return [{ key: tab, label: majorLabel(tab), weeklySets: null, values: sum((e) => parsePartKey(e.part)?.major === tab) }];
  return targets.map((t) => ({
    key: t.key,
    label: chargeLabel({ major: tab, subLabel: t.sub?.label ?? null }),
    weeklySets: t.weeklySets,
    values: sum((e) => inTarget(t, e)),
  }));
}

export function partCharges(
  catalog: Catalog,
  date: string,
  weekSets: Readonly<Record<string, number>>,
  lastDates: Readonly<Record<string, string>>,
): PartCharge[] {
  return catalog.targets.map((t) => {
    const list = catalog.exercises.filter((e) => inTarget(t, e));
    const sets7 = list.reduce((sum, e) => sum + (weekSets[e.id] ?? 0), 0);
    const last = list
      .map((e) => lastDates[e.id])
      .filter((d): d is string => !!d && d <= date)
      .sort()
      .at(-1);
    const daysSince = last ? Math.round(dayNumber(date) - dayNumber(last)) : null;
    return {
      key: t.key,
      major: t.major,
      subLabel: t.sub?.label ?? null,
      intervalDays: t.intervalDays,
      weeklySets: t.weeklySets,
      sets7,
      daysSince,
      lastDate: last ?? null,
      due: daysSince === null || daysSince >= t.intervalDays,
    };
  });
}

export interface PartRecency {
  /** 下の部位のキー */
  id: string;
  /** 下の部位の名前(部位全体の種目は「全体」) */
  label: string;
  /** 最後にやった日からの日数(記録が無ければ null) */
  daysSince: number | null;
}

/**
 * 上の部位の、下の部位ごとの「最後にやってから何日か」(2026-12-17 ユーザー決定「肩なら横と後ろそれぞれで」)。
 * 種目のある下の部位だけ、部位の並び順で出す。種目は本人が変えた部位で数える。
 */
export function partRecency(catalog: Catalog, major: MajorPartId, date: string, lastDates: Readonly<Record<string, string>>): PartRecency[] {
  return groupBySubPart(catalog, major, catalog.exercisesOf(major)).map(({ part, exercises }) => {
    const last = exercises
      .map((e) => lastDates[e.id])
      .filter((d): d is string => !!d && d <= date)
      .sort()
      .at(-1);
    return { id: part.id, label: part.label || "全体", daysSince: last ? Math.round(dayNumber(date) - dayNumber(last)) : null };
  });
}

/** 「今日」「昨日」「3日前」「なし」 */
export function daysAgoLabel(daysSince: number | null): string {
  if (daysSince === null) return "なし";
  if (daysSince === 0) return "今日";
  if (daysSince === 1) return "昨日";
  return `${daysSince}日前`;
}
