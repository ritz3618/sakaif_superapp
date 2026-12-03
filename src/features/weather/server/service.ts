/**
 * 天気・気圧の機能の処理(予報の取得、画面に返す状態、症状の記録、記録からの基準、毎日の通知)。
 *
 * D1 の問い合わせは1回の処理で50回まで(引き継ぎメモ 0-4)。定期実行は、ほかの機能と同じ回で動くので、
 * 1回に取得する地点の数を絞り、設定はまとめて読む。
 */
import { JobError, type FeatureJobContext, type FeatureRequestContext, type FeatureSettings } from "../../../core/server/feature-api";
import { DEFAULT_THRESHOLDS, effectiveThresholds, HOUR_MS, judgeHours, snapshotAt } from "../shared/judge";
import { learnCandidates, REQUIRED_RECORDS, type ExposureHour } from "../shared/learning";
import { dailyMessageValues, homeLine, jstDayStart } from "../shared/summary";
import { weatherWidget } from "../shared/widget-values";
import type { FeatureWidgetData } from "../../../core/shared/widget";
import { fetchWeekly, resolveJmaArea } from "./jma";
import type {
  HourPoint,
  JmaWeek,
  LearningResult,
  Place,
  PlaceForecast,
  Symptom,
  Thresholds,
  UserInfo,
  WeatherState,
} from "../shared/types";
import { jstDayOf } from "../shared/weather-kind";
import { ACTIVE_PROVIDER } from "./active-provider";
import {
  activeRecords,
  closeExpired,
  ensureUser,
  listPlaces,
  listRecords,
  listSymptoms,
  listUsers,
  listPlaceJma,
  markAttempt,
  markJmaAttempt,
  readJmaWeeks,
  setPlaceJma,
  writeJmaError,
  writeJmaWeek,
  markDailySent,
  readForecasts,
  readHours,
  readPlaceLog,
  saveHours,
  selectPlace,
  writeForecast,
  writeForecastError,
  type StoredForecast,
  type UserState,
} from "./repo";

/** 予報を取り直す間隔(MSM は3時間ごとの更新だが、出るのを早く拾うため1時間ごとに取る) */
export const REFRESH_INTERVAL_MS = 60 * 60 * 1000;
/** 失敗したあと、もう一度取りに行くまでの間隔 */
export const RETRY_INTERVAL_MS = 10 * 60 * 1000;
/** 定期実行の1回で取得する地点の数の上限 */
const MAX_FETCH_PER_RUN = 2;
/** これより長く予報が更新されていなければ、定期実行の失敗として数える(続けば共通部分がエラー通知を送る) */
const STALE_ALERT_MS = 3 * 60 * 60 * 1000;
/** 画面に返す過去の範囲: 昨日の0時の6時間前から(前日差と、6時間の変化を出すため) */
function pastFrom(now: number): number {
  return jstDayStart(now) - 30 * HOUR_MS;
}

const THRESHOLD_KEYS = ["dropSlight", "dropModerate", "dropSevere", "rise", "drop6hSevere", "lowPressure"] as const;

/** 夫婦共通の判定の基準 */
export async function baseThresholds(settings: FeatureSettings): Promise<Thresholds> {
  const values = await settings.getMany(THRESHOLD_KEYS);
  const result = { ...DEFAULT_THRESHOLDS };
  for (const key of THRESHOLD_KEYS) {
    const v = values[key];
    if (typeof v === "number") result[key] = v;
  }
  return result;
}

/** 本人の判定の基準(記録からの基準を使う設定なら、反映した値を入れる) */
export async function userThresholds(
  settings: FeatureSettings,
  user: UserState,
  base?: Thresholds,
): Promise<{ thresholds: Thresholds; usingLearned: boolean }> {
  const [shared, own] = await Promise.all([base ? Promise.resolve(base) : baseThresholds(settings), settings.getMany(["useLearned"], user.userId)]);
  const useLearned = own.useLearned === true && (user.learned.drop !== null || user.learned.rise !== null);
  return { thresholds: effectiveThresholds(shared, user.learned, useLearned), usingLearned: useLearned };
}

// ---- 予報の取得 ----

function needsRefresh(stored: StoredForecast | undefined, now: number): boolean {
  if (!stored) return true;
  if (stored.attemptedAt && now - Date.parse(stored.attemptedAt) < RETRY_INTERVAL_MS) return false;
  if (!stored.fetchedAt || now - Date.parse(stored.fetchedAt) >= REFRESH_INTERVAL_MS) return true;
  // 風を取るようにする前(2026-12-03 より前)に取った予報は、すぐ取り直す
  return stored.points.length > 0 && stored.points.every((p) => p.windSpeed === null || p.windSpeed === undefined);
}

/** 1地点の予報を取り直し、過ぎた時間の値を履歴に残す。失敗したら理由を保存して投げる */
export async function refreshPlace(db: D1Database, place: Place, now: Date): Promise<HourPoint[]> {
  const iso = now.toISOString();
  await markAttempt(db, place.id, iso);
  try {
    const points = await ACTIVE_PROVIDER.fetchHours(place.latitude, place.longitude);
    await writeForecast(db, place.id, points, iso);
    await saveHours(
      db,
      place.id,
      points.filter((p) => p.at <= now.getTime() && p.at >= now.getTime() - 48 * HOUR_MS),
    );
    return points;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await writeForecastError(db, place.id, message);
    throw error;
  }
}

/** 履歴と最新の予報をつなげる(同じ時間は最新の予報を使う) */
export function mergePoints(history: readonly HourPoint[], forecast: readonly HourPoint[]): HourPoint[] {
  const map = new Map<number, HourPoint>(history.map((p) => [p.at, p]));
  for (const p of forecast) map.set(p.at, p);
  return [...map.values()].sort((a, b) => a.at - b.at);
}

async function placeForecast(db: D1Database, placeId: number, stored: StoredForecast | undefined, now: number): Promise<PlaceForecast> {
  const from = pastFrom(now);
  const history = (await readHours(db, [placeId], from, now + HOUR_MS)).get(placeId) ?? [];
  return {
    placeId,
    fetchedAt: stored?.fetchedAt ?? null,
    error: stored?.error ?? null,
    points: mergePoints(history, (stored?.points ?? []).filter((p) => p.at >= from)),
  };
}

/** 本人の選んでいる地点(未選択か、消された地点なら、先頭の地点を選ぶ) */
async function currentPlace(db: D1Database, user: UserState, places: readonly Place[]): Promise<Place | null> {
  const found = places.find((p) => p.id === user.placeId);
  if (found) return found;
  const first = places[0];
  if (!first) return null;
  await selectPlace(db, user.userId, first.id);
  user.placeId = first.id;
  return first;
}

async function userNames(ctx: FeatureRequestContext, users: readonly UserState[]): Promise<UserInfo[]> {
  const ids = [...new Set([ctx.user.id, ...users.map((u) => u.userId)])];
  return Promise.all(
    ids.map(async (userId) => {
      if (userId === ctx.user.id) return { userId, name: "自分" };
      const { displayName } = await ctx.settings.getMany(["displayName"], userId);
      return { userId, name: typeof displayName === "string" && displayName.trim() ? displayName.trim() : "家族" };
    }),
  );
}

/** 画面に返す状態(GET /state) */
export async function buildState(ctx: FeatureRequestContext, now: Date, options: { refresh?: boolean } = {}): Promise<WeatherState> {
  const { db } = ctx;
  await closeExpired(db, now);
  const [user, places, users] = await Promise.all([ensureUser(db, ctx.user.id), listPlaces(db), listUsers(db)]);
  const place = await currentPlace(db, user, places);
  const [{ thresholds, usingLearned }, symptoms, active, own, names] = await Promise.all([
    userThresholds(ctx.settings, user),
    listSymptoms(db, ctx.user.id),
    activeRecords(db, ctx.user.id),
    ctx.settings.getMany(["autoSwitch"], ctx.user.id),
    userNames(ctx, users),
  ]);
  let forecast: PlaceForecast | null = null;
  if (place) {
    let stored = (await readForecasts(db, [place.id])).get(place.id);
    // 予報が古ければ、その場で取り直す(画面を開いた人が待つのは、この1地点だけ)
    if (options.refresh !== false && needsRefresh(stored, now.getTime())) {
      try {
        await refreshPlace(db, place, now);
      } catch {
        // 理由は forecast.error で画面に出す
      }
      stored = (await readForecasts(db, [place.id])).get(place.id);
    }
    forecast = await placeForecast(db, place.id, stored, now.getTime());
  }
  const { week: jmaWeek, note: jmaNote } = place
    ? await jmaWeekState(db, place.id, now).catch((e: unknown) => ({ week: null, note: e instanceof Error ? e.message : String(e) }))
    : { week: null, note: null };
  return {
    me: names.find((n) => n.userId === ctx.user.id)!,
    users: names,
    places,
    placeId: place?.id ?? null,
    autoSwitch: own.autoSwitch !== false,
    thresholds,
    usingLearned,
    symptoms,
    active,
    forecast,
    jmaWeek,
    jmaNote,
    now: now.toISOString(),
  };
}

// ---- 気象庁の週間予報(2026-12-03 ユーザー決定) ----

/** 週間予報を読み直す間隔(気象庁の発表は1日2回だが、出るのを早く拾うため1時間ごと) */
const JMA_REFRESH_MS = 60 * 60 * 1000;
/** 地点と区域の結び付けに失敗したとき、もう一度試すまでの間隔 */
const JMA_RETRY_MAP_MS = 24 * 60 * 60 * 1000;
/** これより古い週間予報は出さない(Open-Meteo の値に切り替える) */
const JMA_MAX_AGE_MS = 36 * 60 * 60 * 1000;

/**
 * 地点の、気象庁の週間予報と、出せないときの理由。
 * 画面を開いたときに、区域が未設定ならその場で結び付け、週間予報が無い・古いならその場で読む
 * (定期実行を待たずに出すため。失敗した直後は RETRY_INTERVAL_MS のあいだ読み直さない)。
 */
export async function jmaWeekState(db: D1Database, placeId: number, now: Date): Promise<{ week: JmaWeek | null; note: string | null }> {
  let place = (await listPlaceJma(db)).find((p) => p.placeId === placeId);
  if (!place) return { week: null, note: null };
  if (!place.office && (!place.checkedAt || now.getTime() - Date.parse(place.checkedAt) > JMA_RETRY_MAP_MS)) {
    await mapPlaceToJma(db, place, now);
    place = (await listPlaceJma(db)).find((p) => p.placeId === placeId) ?? place;
  }
  if (!place.office || !place.weekArea) return { week: null, note: "地点を気象庁の予報の区域に結び付けられませんでした" };
  const office = place.office;
  let stored = (await readJmaWeeks(db, [office])).get(office);
  const fresh = (s: typeof stored) => !!s?.data && !!s.fetchedAt && now.getTime() - Date.parse(s.fetchedAt) < JMA_REFRESH_MS;
  const retrying = stored?.attemptedAt && now.getTime() - Date.parse(stored.attemptedAt) < RETRY_INTERVAL_MS;
  if (!fresh(stored) && !retrying) {
    await loadJmaWeek(db, office, now);
    stored = (await readJmaWeeks(db, [office])).get(office);
  }
  if (stored?.data && stored.fetchedAt && now.getTime() - Date.parse(stored.fetchedAt) <= JMA_MAX_AGE_MS) {
    return { week: stored.data[place.weekArea] ?? Object.values(stored.data)[0] ?? null, note: null };
  }
  return { week: null, note: stored?.error ? `気象庁の週間予報を読めませんでした(${stored.error})` : "気象庁の週間予報をまだ読んでいません" };
}

/** 府県の週間予報を読んで保存する(失敗したら理由を保存する。投げない) */
async function loadJmaWeek(db: D1Database, office: string, now: Date): Promise<void> {
  const iso = now.toISOString();
  await markJmaAttempt(db, office, iso);
  try {
    await writeJmaWeek(db, office, await fetchWeekly(office), iso);
  } catch (error) {
    console.warn(`[weather] 気象庁の週間予報(${office})を読めませんでした`, error);
    await writeJmaError(db, office, error instanceof Error ? error.message : String(error));
  }
}

/** 地点を、気象庁の府県と週間予報の区域に結び付ける(失敗しても投げない) */
export async function mapPlaceToJma(db: D1Database, place: { placeId: number; latitude: number; longitude: number }, now: Date): Promise<void> {
  let area: { office: string; weekArea: string } | null = null;
  try {
    area = await resolveJmaArea(place.latitude, place.longitude);
  } catch (error) {
    console.warn(`[weather] 地点 ${place.placeId} を気象庁の区域に結び付けられませんでした`, error);
  }
  await setPlaceJma(db, place.placeId, area, now.toISOString());
}

/**
 * 定期実行の中で、気象庁の週間予報を少しずつ整える(1回に、結び付け1地点と、府県の週間予報1つまで)。
 * 週間予報は補助の情報なので、失敗しても定期実行の失敗にはしない(画面は Open-Meteo の値に切り替える)。
 */
async function refreshJma(db: D1Database, now: Date): Promise<void> {
  const places = await listPlaceJma(db);
  const unmapped = places.find(
    (p) => !p.office && (!p.checkedAt || now.getTime() - Date.parse(p.checkedAt) > JMA_RETRY_MAP_MS),
  );
  if (unmapped) await mapPlaceToJma(db, unmapped, now);
  const offices = [...new Set(places.map((p) => p.office).filter((o): o is string => !!o))];
  if (offices.length === 0) return;
  const stored = await readJmaWeeks(db, offices);
  const due = offices.find((office) => {
    const s = stored.get(office);
    if (s?.attemptedAt && now.getTime() - Date.parse(s.attemptedAt) < RETRY_INTERVAL_MS) return false;
    return !s?.fetchedAt || now.getTime() - Date.parse(s.fetchedAt) >= JMA_REFRESH_MS;
  });
  if (!due) return;
  await loadJmaWeek(db, due, now);
}

/** 地点の、時刻 at の前後の値(症状の記録に保存する気圧と変化量を出すため) */
export async function pointsAround(db: D1Database, placeId: number, at: number): Promise<HourPoint[]> {
  const from = at - 8 * HOUR_MS;
  const to = at + 2 * HOUR_MS;
  const [history, stored] = await Promise.all([readHours(db, [placeId], from, to), readForecasts(db, [placeId])]);
  const forecast = (stored.get(placeId)?.points ?? []).filter((p) => p.at >= from && p.at < to);
  return mergePoints(history.get(placeId) ?? [], forecast);
}

export async function snapshotFor(db: D1Database, placeId: number | null, at: number) {
  if (placeId === null) return { pressure: null, change3h: null, change6h: null };
  return snapshotAt(await pointsAround(db, placeId, at), at);
}

// ---- 記録からの基準 ----

/** 集計に使う期間(1年) */
const LEARNING_DAYS = 365;

/**
 * その人が、それぞれの時間にどの地点にいたか(選んでいた地点)を、切り替えの履歴から決める。
 * 履歴より前の時間は、最初に選んだ地点にいたものとする。
 */
export function placeTimeline(log: readonly { at: number; placeId: number }[], hours: readonly number[]): (number | null)[] {
  let i = 0;
  let current = log[0]?.placeId ?? null;
  return hours.map((h) => {
    while (i < log.length && log[i]!.at <= h + HOUR_MS - 1) {
      current = log[i]!.placeId;
      i += 1;
    }
    return current;
  });
}

export async function buildLearning(db: D1Database, userId: number, symptoms: readonly Symptom[], now: Date): Promise<LearningResult[]> {
  const from = Math.floor((now.getTime() - LEARNING_DAYS * 24 * HOUR_MS) / HOUR_MS) * HOUR_MS;
  const [records, log] = await Promise.all([
    listRecords(db, userId, new Date(from).toISOString(), 5000),
    readPlaceLog(db, userId),
  ]);
  const enough = symptoms.filter((s) => records.filter((r) => r.symptomId === s.id).length >= REQUIRED_RECORDS);
  // 集計は、最初に地点を選んだ時か、最初の記録のうち早いほうから
  const firstRecord = records.length ? Math.min(...records.map((r) => Date.parse(r.startedAt))) : Infinity;
  const start = Math.max(from, Math.floor(Math.min(log[0]?.at ?? Infinity, firstRecord) / HOUR_MS) * HOUR_MS);
  let exposure: ExposureHour[] = [];
  if (enough.length > 0 && Number.isFinite(start)) {
    const end = Math.floor(now.getTime() / HOUR_MS) * HOUR_MS;
    const hours: number[] = [];
    for (let h = start; h <= end; h += HOUR_MS) hours.push(h);
    const where = placeTimeline(log, hours);
    const placeIds = [...new Set(where.filter((p): p is number => p !== null))];
    const history = await readHours(db, placeIds, start - 7 * HOUR_MS, end + HOUR_MS);
    const changes = new Map<number, Map<number, { change3h: number | null; change6h: number | null }>>();
    for (const [placeId, points] of history) {
      changes.set(placeId, new Map(judgeHours(points, DEFAULT_THRESHOLDS).map((j) => [j.at, { change3h: j.change3h, change6h: j.change6h }])));
    }
    // 14:20 に始まった症状は、14時の時間に数え、14時までの3時間(11時→14時)の変化と結び付ける
    exposure = hours.map((h, i) => {
      const c = where[i] === null ? undefined : changes.get(where[i]!)?.get(h);
      return { at: h, change3h: c?.change3h ?? null, change6h: c?.change6h ?? null };
    });
  }
  const usable = new Set(exposure.filter((e) => e.change3h !== null).map((e) => e.at));
  return symptoms.map((s) => {
    const own = records.filter((r) => r.symptomId === s.id);
    const onsets = own.map((r) => Math.floor(Date.parse(r.startedAt) / HOUR_MS) * HOUR_MS);
    const counted = onsets.filter((at) => usable.has(at));
    const ready = own.length >= REQUIRED_RECORDS && counted.length > 0;
    return {
      symptomId: s.id,
      label: s.label,
      records: ready ? counted.length : own.length,
      required: REQUIRED_RECORDS,
      candidates: ready ? learnCandidates(exposure, counted) : [],
    };
  });
}

// ---- ホームのカード ----

/** iPhone のウィジェットに載せる値(本人が選んでいる地点。地点が無ければ null) */
export async function buildWidget(ctx: FeatureRequestContext, now: Date): Promise<FeatureWidgetData | null> {
  const { db } = ctx;
  const [user, places, choice] = await Promise.all([ensureUser(db, ctx.user.id), listPlaces(db), ctx.settings.get("widgetPlace", ctx.user.id)]);
  if (places.length === 0) return null;
  // 初期値は地点の一覧の1番目(2026-12-03 ユーザー決定)。設定で「さぶーるの画面で選んでいる地点」にもできる
  const place = (choice === "selected" ? places.find((p) => p.id === user.placeId) : null) ?? places[0]!;
  const [stored, { thresholds }] = await Promise.all([readForecasts(db, [place.id]), userThresholds(ctx.settings, user)]);
  return weatherWidget(stored.get(place.id)?.points ?? [], thresholds, now.getTime(), place.name);
}

export async function buildHomeSummary(ctx: FeatureRequestContext, now: Date): Promise<string | null> {
  const { db } = ctx;
  const [user, places] = await Promise.all([ensureUser(db, ctx.user.id), listPlaces(db)]);
  if (places.length === 0) return "地点を登録してください";
  const place = places.find((p) => p.id === user.placeId) ?? places[0]!;
  const stored = (await readForecasts(db, [place.id])).get(place.id);
  if (!stored?.points.length) return `${place.name} 予報を取得中`;
  const { thresholds } = await userThresholds(ctx.settings, user);
  return homeLine(place.name, stored.points, thresholds, now.getTime());
}

// ---- 定期実行 ----

/** 予報の取り直し(古い地点から、1回に MAX_FETCH_PER_RUN 地点まで) */
async function refreshStale(ctx: FeatureJobContext, places: readonly Place[], now: Date): Promise<Map<number, StoredForecast>> {
  const stored = await readForecasts(ctx.db, places.map((p) => p.id));
  const due = places
    .filter((p) => needsRefresh(stored.get(p.id), now.getTime()))
    .sort((a, b) => (Date.parse(stored.get(a.id)?.fetchedAt ?? "") || 0) - (Date.parse(stored.get(b.id)?.fetchedAt ?? "") || 0))
    .slice(0, MAX_FETCH_PER_RUN);
  for (const place of due) {
    try {
      const points = await refreshPlace(ctx.db, place, now);
      stored.set(place.id, { fetchedAt: now.toISOString(), attemptedAt: now.toISOString(), error: null, points });
    } catch (error) {
      console.warn(`[weather] 地点 ${place.id} の予報を取得できませんでした`, error);
    }
  }
  return stored;
}

/** 毎日の事前の通知。設定した時刻を過ぎたら、その日のうちに1回送る */
async function sendDaily(
  ctx: FeatureJobContext,
  users: readonly UserState[],
  places: readonly Place[],
  stored: Map<number, StoredForecast>,
  now: Date,
): Promise<void> {
  const today = jstDayOf(now.getTime());
  const minutes = Math.floor((now.getTime() - jstDayStart(now.getTime())) / 60000);
  let base: Thresholds | null = null;
  for (const user of users) {
    if (user.dailySentOn === today) continue;
    const own = await ctx.settings.getMany(["dailyNotify", "dailyNotifyTime"], user.userId);
    if (own.dailyNotify !== true) continue;
    const [h, m] = String(own.dailyNotifyTime ?? "20:00").split(":").map(Number);
    if (minutes < (h ?? 20) * 60 + (m ?? 0)) continue;
    const place = places.find((p) => p.id === user.placeId) ?? places[0];
    const points = place ? stored.get(place.id)?.points : undefined;
    if (!place || !points?.length) continue;
    base ??= await baseThresholds(ctx.settings);
    const { thresholds } = await userThresholds(ctx.settings, user, base);
    const [result] = await ctx.notify({
      type: "daily_forecast",
      to: [user.userId],
      dedupeKey: `daily:${today}`,
      values: dailyMessageValues(place.name, points, thresholds, now.getTime()),
      url: "/weather/",
      tag: "weather-daily",
    });
    // 通知を避ける時間帯で保留になったときは、次の回にもう一度判定する
    if (result && result.outcome !== "deferred_quiet") await markDailySent(ctx.db, user.userId, today);
  }
}

export async function runScheduledJob(ctx: FeatureJobContext): Promise<void> {
  const now = ctx.scheduledAt;
  await closeExpired(ctx.db, now);
  const places = await listPlaces(ctx.db);
  if (places.length === 0) return;
  const stored = await refreshStale(ctx, places, now);
  await refreshJma(ctx.db, now).catch((error) => console.warn("[weather] 気象庁の週間予報の更新に失敗しました", error));
  const users = await listUsers(ctx.db);
  await sendDaily(ctx, users, places, stored, now);
  // 予報が長く更新されていない地点があれば、失敗として数える(続けば、共通部分がエラー通知を送る)
  const stale = places.filter((p) => {
    const s = stored.get(p.id);
    return s?.attemptedAt && (!s.fetchedAt || now.getTime() - Date.parse(s.fetchedAt) > STALE_ALERT_MS);
  });
  if (stale.length > 0) {
    const reason = stored.get(stale[0]!.id)?.error ?? "理由不明";
    throw new JobError(
      { 内容: "天気の予報の取得", 対処: "しばらく待っても直らなければ、地点の設定を確かめてね" },
      `${stale.map((p) => p.name).join("・")}の予報が3時間以上更新されていません(${reason})`,
    );
  }
}
