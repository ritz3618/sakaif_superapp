/**
 * 取得、通知、画面用のまとめ。
 * 記録は共通データ(source = "piyolog")に置き、取得の状態だけを、この機能のテーブル(piyolog_state)に置く。
 */
import {
  JobError,
  type DataRecord,
  type DataRecordInput,
  type FeatureJobContext,
  type FeatureSettings,
  type JobErrorHint,
  type SharedData,
} from "../../../core/server/feature-api";
import { DAY_MS, MINUTE_MS, jstDate, jstDayStart, jstStartOfDay } from "../../../core/shared/time";
import type { LatestValue, PiyologDataInfo, PiyologDaySummary, PiyologSummary, PiyologWeek, RoomDayStats } from "../shared/api";
import { DIAPER_TYPES, FEEDING_TYPES, PIYOLOG_SOURCE, ROOM_SOURCE, SLEEP_TYPE, WAKE_TYPE } from "../shared/records";
import { awakeAlert, diaperAlert, expiryAlert, feedExpiry, feedingAlert, type LastRecord } from "./alerts";
import { FeedError, fetchFeed, type Feed, type FeedRecord } from "./feed";
import { readSyncState, writeSyncState } from "./repo";
import type { Thresholds } from "../shared/room-api";
import { evaluate } from "../shared/room-thresholds";
import { warmDailyCache } from "./daily";
import { roomDayStats, roomThresholds, runRoomJob } from "./room";
import { computeStats, computeTimeline, previousSpanMinutes } from "./stats";

/** 429 を受けたあと、取得を控える時間 */
const PAUSE_AFTER_RATE_LIMIT_MS = 15 * MINUTE_MS;
/** 通知の判定に使うデータの新しさの上限(これより古ければ、誤通知を避けるため判定しない) */
const MAX_DATA_AGE_FOR_ALERTS_MS = 15 * MINUTE_MS;

export interface FeedConfig {
  url: string | null;
  /** 期限の計算に使う作成日(入力された作成日、なければURLを保存した日) */
  createdOn: string | null;
}

export async function feedConfig(settings: FeatureSettings): Promise<FeedConfig> {
  const [url, created] = await Promise.all([settings.getWithMeta("feedUrl"), settings.get("feedCreatedOn")]);
  if (typeof url.value !== "string" || !url.value) return { url: null, createdOn: null };
  const createdOn = typeof created === "string" ? created : url.updatedAt ? jstDate(new Date(url.updatedAt)) : null;
  return { url: url.value, createdOn };
}

/** フィードの記録を、共通データの形にする(id = event_id、kind = type、note = メモ、payload = 記録そのもの)。 */
export function toDataRecord(record: FeedRecord): DataRecordInput {
  const v = record.value;
  return {
    id: record.event_id,
    kind: record.type,
    recordedAt: record.datetime,
    value: typeof v?.value === "number" ? v.value : null,
    unit: typeof v?.unit === "string" ? v.unit : null,
    note: typeof record.memo === "string" ? record.memo : null,
    payload: JSON.stringify(record),
  };
}

export function feedToSnapshot(feed: Feed) {
  return { from: feed.from, to: feed.to, records: feed.records.map(toDataRecord) };
}

export type SyncOutcome = { status: "synced"; written: number; deleted: number } | { status: "paused"; until: string };

/** フィードを取得して保存する。失敗したら状態を記録して、エラーを投げる(URL はどこにも残さない)。 */
export async function syncFeed(
  db: D1Database,
  data: SharedData,
  url: string,
  now: Date,
  fetcher?: typeof fetch,
): Promise<SyncOutcome> {
  const state = await readSyncState(db);
  if (state.pauseUntil && Date.parse(state.pauseUntil) > now.getTime()) {
    return { status: "paused", until: state.pauseUntil };
  }
  const at = now.toISOString();
  try {
    const feed = await fetchFeed(url, fetcher);
    const result = await data.applySnapshot(PIYOLOG_SOURCE, feedToSnapshot(feed));
    await writeSyncState(db, {
      lastSuccessAt: at,
      lastAttemptAt: at,
      lastAttemptOk: true,
      lastError: null,
      pauseUntil: null,
      feedFrom: feed.from,
    });
    return { status: "synced", written: result.written, deleted: result.deleted };
  } catch (error) {
    const message = error instanceof FeedError ? error.message : "フィードの保存中にエラーが起きました";
    const pauseUntil =
      error instanceof FeedError && error.kind === "rate_limited"
        ? new Date(now.getTime() + PAUSE_AFTER_RATE_LIMIT_MS).toISOString()
        : null;
    await writeSyncState(db, { ...state, lastAttemptAt: at, lastAttemptOk: false, lastError: message, pauseUntil });
    throw error instanceof FeedError ? error : new Error(message);
  }
}

function toLast(record: DataRecord | null): LastRecord | null {
  return record
    ? { eventId: record.id, type: record.kind, at: Date.parse(record.recordedAt), value: record.value, unit: record.unit }
    : null;
}

/**
 * エラー通知の {内容} と {対処}(2026-12-01 ユーザー了承)。グラフの集計の失敗は、共通部分の既定の文にする。
 */
const FEED_HINT: JobErrorHint = {
  内容: "ぴよログの取得",
  対処: "ぴよログでフィードURLが使えるか確かめて、必要なら設定画面で入れ替えてね",
};
const ROOM_HINT: JobErrorHint = { 内容: "室温・湿度の取得", 対処: "設定画面でSwitchBotのトークンを確かめてね" };

/** 5分おきの定期実行。フィードと室温・湿度は、片方が失敗しても、もう片方は行う(失敗はまとめて報告する)。 */
export async function runScheduledJob(ctx: FeatureJobContext): Promise<void> {
  const errors: unknown[] = [];
  const jobs: [(ctx: FeatureJobContext) => Promise<void>, JobErrorHint | null][] = [
    [runFeedJob, FEED_HINT],
    [runRoomJob, ROOM_HINT],
    [warmChartJob, null],
  ];
  for (const [job, hint] of jobs) {
    try {
      await job(ctx);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push(hint ? new JobError(hint, message, { cause: error }) : error);
    }
  }
  if (errors.length > 0) throw JobError.combine(errors);
}

/** グラフ用の1日ごとの集計を、少しずつ作っておく(グラフの画面を速く出すため) */
async function warmChartJob(ctx: FeatureJobContext): Promise<void> {
  await warmDailyCache(ctx.db, ctx.data, new Date());
}

/** フィードの取得と通知。フィードURLが未設定なら、何もしない(失敗ではない)。 */
async function runFeedJob(ctx: FeatureJobContext): Promise<void> {
  const config = await feedConfig(ctx.settings);
  if (!config.url) return;
  const now = new Date();
  await syncFeed(ctx.db, ctx.data, config.url, now);

  // 取得を控えている間など、データが古いときは通知の判定をしない(誤通知を避ける)
  const state = await readSyncState(ctx.db);
  const fresh = !!state.lastSuccessAt && now.getTime() - Date.parse(state.lastSuccessAt) <= MAX_DATA_AGE_FOR_ALERTS_MS;
  const [feedingInterval, diaperInterval, activityLimit, lastFeeding, lastDiaper, lastSleepEvent] = await Promise.all([
    ctx.settings.get("feedingIntervalMinutes"),
    ctx.settings.get("diaperIntervalMinutes"),
    ctx.settings.get("activityLimitMinutes"),
    fresh ? ctx.data.latest(PIYOLOG_SOURCE, FEEDING_TYPES) : Promise.resolve(null),
    fresh ? ctx.data.latest(PIYOLOG_SOURCE, DIAPER_TYPES) : Promise.resolve(null),
    fresh ? ctx.data.latest(PIYOLOG_SOURCE, [SLEEP_TYPE, WAKE_TYPE]) : Promise.resolve(null),
  ]);
  const alerts = [
    fresh ? feedingAlert(toLast(lastFeeding), feedingInterval as number, now.getTime()) : null,
    fresh ? diaperAlert(toLast(lastDiaper), diaperInterval as number, now.getTime()) : null,
    fresh ? awakeAlert(toLast(lastSleepEvent), activityLimit as number, now.getTime()) : null,
    expiryAlert(config.createdOn, now.getTime()),
  ];
  for (const alert of alerts) {
    if (!alert) continue;
    await ctx.notify({
      type: alert.type,
      to: "all",
      dedupeKey: alert.dedupeKey,
      ...alert.content,
      url: alert.type === "feed_expiring" ? "/settings/" : `/${ctx.feature.id}/`,
      tag: `${ctx.feature.id}-${alert.type}`,
    });
  }
}

/** 室温・湿度の最新の値と、今の基準との比較 */
function roomOf(temp: DataRecord | null, hum: DataRecord | null, t: Thresholds, day: RoomDayStats | null): PiyologSummary["room"] {
  if (!temp && !hum) return null;
  const warnings: NonNullable<PiyologSummary["room"]>["warnings"] = [];
  for (const [metric, r] of [["temperature", temp], ["humidity", hum]] as const) {
    const w = r?.value != null ? evaluate(metric, r.value, t) : null;
    if (w) warnings.push({ metric, direction: w.direction, threshold: w.threshold });
  }
  const at = [temp?.recordedAt, hum?.recordedAt].filter((x): x is string => !!x).sort().at(-1)!;
  return { at, temperature: temp?.value ?? null, humidity: hum?.value ?? null, warnings, day };
}

const toLatest = (r: DataRecord | null): LatestValue | null =>
  r ? { at: r.recordedAt, value: r.value, unit: r.unit } : null;

/** 画面に出すまとめ */
export async function buildSummary(
  db: D1Database,
  data: SharedData,
  settings: FeatureSettings,
  now: Date,
): Promise<PiyologSummary> {
  const config = await feedConfig(settings);
  // 過去7日と、7日前の夜からの睡眠のため、8日前の0時から読む
  const since = new Date(jstStartOfDay(now).getTime() - 8 * DAY_MS).toISOString();
  const [state, rows, earliest, interval, target, activityLimit, lastFeeding, lastPee, lastPoop, temperature, weight, height, bath, roomTemp, roomHum, roomT, roomDay] =
    await Promise.all([
      readSyncState(db),
      data.query(PIYOLOG_SOURCE, { from: since }),
      data.earliestAt(PIYOLOG_SOURCE),
      settings.get("feedingIntervalMinutes"),
      settings.get("dailyFeedingTargetMl"),
      settings.get("activityLimitMinutes"),
      data.latest(PIYOLOG_SOURCE, FEEDING_TYPES),
      data.latest(PIYOLOG_SOURCE, ["Pee"]),
      data.latest(PIYOLOG_SOURCE, ["Poop"]),
      data.latest(PIYOLOG_SOURCE, ["Temperature"]),
      data.latest(PIYOLOG_SOURCE, ["Weight"]),
      data.latest(PIYOLOG_SOURCE, ["Height"]),
      data.latest(PIYOLOG_SOURCE, ["Bath"]),
      data.latest(ROOM_SOURCE, ["temperature"]),
      data.latest(ROOM_SOURCE, ["humidity"]),
      roomThresholds(settings),
      roomDayStats(data, jstDate(now), now),
    ]);
  const records = rows.map((r) => ({ type: r.kind, at: Date.parse(r.recordedAt), value: r.value, unit: r.unit }));
  const earliestAt = earliest ? Date.parse(earliest) : null;
  const stats = computeStats(records, now.getTime(), earliestAt);

  const sleepEvents = rows.filter((r) => r.kind === SLEEP_TYPE || r.kind === WAKE_TYPE);
  const lastSleepEvent = sleepEvents.at(-1);
  const lastSleep = [...sleepEvents].reverse().find((r) => r.kind === SLEEP_TYPE);
  const lastWake = [...sleepEvents].reverse().find((r) => r.kind === WAKE_TYPE);

  return {
    configured: config.url !== null,
    now: now.toISOString(),
    sync: {
      lastSuccessAt: state.lastSuccessAt ?? null,
      lastAttemptAt: state.lastAttemptAt ?? null,
      lastAttemptOk: state.lastAttemptOk ?? null,
      lastError: state.lastError ?? null,
    },
    feeding: {
      last: lastFeeding
        ? {
            at: lastFeeding.recordedAt,
            amountMl: lastFeeding.value !== null && lastFeeding.unit === "ml" ? lastFeeding.value : null,
          }
        : null,
      intervalMinutes: interval as number,
      dailyTargetMl: typeof target === "number" ? target : null,
    },
    pee: { lastAt: lastPee?.recordedAt ?? null },
    poop: { lastAt: lastPoop?.recordedAt ?? null },
    sleep: {
      state: !lastSleepEvent ? "unknown" : lastSleepEvent.kind === SLEEP_TYPE ? "sleeping" : "awake",
      since: lastSleepEvent?.recordedAt ?? null,
      lastSleepAt: lastSleep?.recordedAt ?? null,
      lastWakeAt: lastWake?.recordedAt ?? null,
      previousMinutes: previousSpanMinutes(records, now.getTime()),
      activityLimitMinutes: activityLimit as number,
    },
    today: stats.today,
    comparison: { sameTime: stats.sameTime, fullDay: stats.fullDay, perFeedingMl: stats.perFeedingMl },
    latest: {
      temperature: toLatest(temperature),
      weight: toLatest(weight),
      height: toLatest(height),
      bath: toLatest(bath),
    },
    room: roomOf(roomTemp, roomHum, roomT, roomDay),
    timeline: computeTimeline(records, now.getTime(), earliestAt),
    expiry: config.createdOn ? { createdOn: config.createdOn, ...feedExpiry(config.createdOn, now.getTime()) } : null,
  };
}

/** フィードの範囲の始まり(まだ取得できていなければ null) */
async function feedFrom(db: D1Database, now: Date): Promise<Date | null> {
  const state = await readSyncState(db);
  return state.feedFrom ? new Date(Math.min(Date.parse(state.feedFrom), now.getTime())) : null;
}

/** テキストの取り込みで扱う期間の終わり(フィードの範囲の始まり。フィードを使っていなければ今) */
export async function importCutoff(db: D1Database, now: Date): Promise<Date> {
  return (await feedFrom(db, now)) ?? now;
}

/** データの管理の画面に出す情報 */
export async function buildDataInfo(
  db: D1Database,
  data: SharedData,
  settings: FeatureSettings,
  now: Date,
): Promise<PiyologDataInfo> {
  const [config, stored, cutoff] = await Promise.all([
    feedConfig(settings),
    data.stats(PIYOLOG_SOURCE),
    feedFrom(db, now),
  ]);
  return {
    configured: config.url !== null,
    stored,
    importCutoff: cutoff?.toISOString() ?? null,
    expiry: config.createdOn ? { createdOn: config.createdOn, ...feedExpiry(config.createdOn, now.getTime()) } : null,
  };
}

// ---- 過去の日の表示(2026-11-27 ユーザー。今日の表示を速く保つため、今日のまとめとは別に読む) ----

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** YYYY-MM-DD を検査する(今日より先の日は受け付けない) */
export function parseDay(value: string | undefined, now: Date): string | null {
  if (!value || !DATE_PATTERN.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) return null;
  return value <= jstDate(now) ? value : null;
}

/** その日と、その前の7日の記録(睡眠が前の夜から続く分も含めるため、8日前の0時から) */
async function rowsAround(data: SharedData, day: string) {
  const start = jstDayStart(day).getTime();
  const rows = await data.query(PIYOLOG_SOURCE, {
    from: new Date(start - 8 * DAY_MS).toISOString(),
    to: new Date(start + DAY_MS).toISOString(),
  });
  return rows.map((r) => ({ type: r.kind, at: Date.parse(r.recordedAt), value: r.value, unit: r.unit }));
}

/** 1週間の過ごし方(その日を含む7日分)。記録を1回読むだけなので速い */
export async function buildWeek(data: SharedData, day: string, now: Date): Promise<PiyologWeek> {
  const [records, earliest] = await Promise.all([rowsAround(data, day), data.earliestAt(PIYOLOG_SOURCE)]);
  const end = Math.min(jstDayStart(day).getTime() + DAY_MS - 1, now.getTime());
  return { date: day, days: computeTimeline(records, end, earliest ? Date.parse(earliest) : null) };
}

/** 過去の日のまとめ(その日の0時〜24時と、その前の7日の平均) */
export async function buildDaySummary(data: SharedData, settings: FeatureSettings, day: string): Promise<PiyologDaySummary> {
  const dayEnd = new Date(jstDayStart(day).getTime() + DAY_MS);
  const before = (kinds: string[]) =>
    data.query(PIYOLOG_SOURCE, { kinds, to: dayEnd.toISOString(), order: "desc", limit: 1 }).then((r) => r[0] ?? null);
  const [records, earliest, target, room, temperature, weight, height, bath] = await Promise.all([
    rowsAround(data, day),
    data.earliestAt(PIYOLOG_SOURCE),
    settings.get("dailyFeedingTargetMl"),
    roomDayStats(data, day),
    before(["Temperature"]),
    before(["Weight"]),
    before(["Height"]),
    before(["Bath"]),
  ]);
  // その日の終わりを「今」とみなすと、「今日」= その日1日分、「同じ時刻まで」= 前の7日の1日分 になる
  const stats = computeStats(records, dayEnd.getTime() - 1, earliest ? Date.parse(earliest) : null);
  return {
    date: day,
    day: stats.today,
    fullDay: stats.fullDay,
    perFeedingMl: stats.perFeedingMl,
    dailyTargetMl: typeof target === "number" ? target : null,
    room,
    latest: { temperature: toLatest(temperature), weight: toLatest(weight), height: toLatest(height), bath: toLatest(bath) },
  };
}
