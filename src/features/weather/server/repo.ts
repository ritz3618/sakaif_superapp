/** 天気・気圧の機能のテーブルの読み書き(D1)。 */
import type { HourPoint, JmaWeek, LearnedThresholds, Place, Symptom, SymptomRecord, WeatherKind } from "../shared/types";

/** 症状ボタンの初期値(10-5f) */
export const DEFAULT_SYMPTOMS = ["頭痛", "眠気・怠さ", "関節痛", "落ち込み"];
/** 「治った」が押されないまま、この時間がたったら自動で終わったことにする(10-5c) */
export const AUTO_END_MS = 3 * 60 * 60 * 1000;

const nowIso = () => new Date().toISOString();

// ---- 地点 ----

interface PlaceRow {
  id: number;
  name: string;
  latitude: number;
  longitude: number;
  address: string | null;
}

const toPlace = (r: PlaceRow): Place => ({ id: r.id, name: r.name, latitude: r.latitude, longitude: r.longitude, address: r.address });

export async function listPlaces(db: D1Database): Promise<Place[]> {
  const rows = await db
    .prepare("SELECT id, name, latitude, longitude, address FROM weather_places WHERE deleted_at IS NULL ORDER BY sort, id")
    .all<PlaceRow>();
  return rows.results.map(toPlace);
}

/** 削除した地点も含めて、名前を引く(記録の表示用) */
export async function placeNames(db: D1Database): Promise<Map<number, string>> {
  const rows = await db.prepare("SELECT id, name FROM weather_places").all<{ id: number; name: string }>();
  return new Map(rows.results.map((r) => [r.id, r.name]));
}

export async function insertPlace(
  db: D1Database,
  input: { name: string; latitude: number; longitude: number; address: string | null },
  userId: number,
): Promise<number> {
  const row = await db
    .prepare(
      "INSERT INTO weather_places (name, latitude, longitude, address, sort, created_by, created_at) " +
        "VALUES (?, ?, ?, ?, (SELECT COALESCE(MAX(sort), 0) + 1 FROM weather_places), ?, ?) RETURNING id",
    )
    .bind(input.name, input.latitude, input.longitude, input.address, userId, nowIso())
    .first<{ id: number }>();
  if (!row) throw new Error("地点を保存できませんでした");
  return row.id;
}

export async function renamePlace(db: D1Database, id: number, name: string): Promise<void> {
  await db.prepare("UPDATE weather_places SET name = ? WHERE id = ? AND deleted_at IS NULL").bind(name, id).run();
}

/** 並び順を、渡した id の順にする */
export async function reorderPlaces(db: D1Database, ids: readonly number[]): Promise<void> {
  if (ids.length === 0) return;
  await db.batch(ids.map((id, i) => db.prepare("UPDATE weather_places SET sort = ? WHERE id = ?").bind(i + 1, id)));
}

/** 地点は消しても行を残す(過去の記録と学習のため。量は1地点で1年に約1MB) */
export async function deletePlace(db: D1Database, id: number): Promise<void> {
  await db.batch([
    db.prepare("UPDATE weather_places SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL").bind(nowIso(), id),
    // この地点を選んでいた人は、未選択に戻す(画面を開いたときに、先頭の地点が選ばれる)
    db.prepare("UPDATE weather_users SET place_id = NULL WHERE place_id = ?").bind(id),
  ]);
}

// ---- 予報と、1時間ごとの値の履歴 ----

/**
 * 予報の JSON は、1時間を [時刻(秒), 気圧, 気温, 天気, 降水量, 湿度, 昼か, 細かさ, 風速, 風向, 降水確率] の配列で持つ(量を減らすため)。
 * 風速・風向・降水確率は 2026-12-03 に足した(それより前に保存した予報には無いので、無ければ null として読む)。
 */
type PackedPoint = [
  number,
  number | null,
  number | null,
  WeatherKind | null,
  number | null,
  number | null,
  0 | 1 | null,
  "f" | "c",
  (number | null)?,
  (number | null)?,
  (number | null)?,
];

export function packPoints(points: readonly HourPoint[]): string {
  return JSON.stringify(
    points.map((p): PackedPoint => [
      p.at / 1000,
      p.pressure,
      p.temperature,
      p.weather,
      p.precipitation,
      p.humidity,
      p.isDay === null ? null : p.isDay ? 1 : 0,
      p.resolution === "fine" ? "f" : "c",
      p.windSpeed ?? null,
      p.windDirection ?? null,
      p.precipProbability ?? null,
    ]),
  );
}

export function unpackPoints(json: string | null): HourPoint[] {
  if (!json) return [];
  return (JSON.parse(json) as PackedPoint[]).map(([at, pressure, temperature, weather, precipitation, humidity, isDay, res, windSpeed, windDirection, pop]) => ({
    at: at * 1000,
    pressure,
    temperature,
    weather,
    precipitation,
    humidity,
    isDay: isDay === null ? null : isDay === 1,
    resolution: res === "f" ? "fine" : "coarse",
    windSpeed: windSpeed ?? null,
    windDirection: windDirection ?? null,
    precipProbability: pop ?? null,
  }));
}

export interface StoredForecast {
  fetchedAt: string | null;
  attemptedAt: string | null;
  error: string | null;
  points: HourPoint[];
}

export async function readForecasts(db: D1Database, placeIds: readonly number[]): Promise<Map<number, StoredForecast>> {
  const result = new Map<number, StoredForecast>();
  if (placeIds.length === 0) return result;
  const rows = await db
    .prepare(
      `SELECT place_id, fetched_at, attempted_at, error, points FROM weather_forecasts WHERE place_id IN (${placeIds.map(() => "?").join(",")})`,
    )
    .bind(...placeIds)
    .all<{ place_id: number; fetched_at: string | null; attempted_at: string | null; error: string | null; points: string | null }>();
  for (const r of rows.results) {
    result.set(r.place_id, { fetchedAt: r.fetched_at, attemptedAt: r.attempted_at, error: r.error, points: unpackPoints(r.points) });
  }
  return result;
}

/** 取得の試行の時刻だけを先に記録する(続けて失敗しても、何度も取りに行かないため) */
export async function markAttempt(db: D1Database, placeId: number, at: string): Promise<void> {
  await db
    .prepare(
      "INSERT INTO weather_forecasts (place_id, attempted_at) VALUES (?, ?) ON CONFLICT(place_id) DO UPDATE SET attempted_at = excluded.attempted_at",
    )
    .bind(placeId, at)
    .run();
}

export async function writeForecast(db: D1Database, placeId: number, points: readonly HourPoint[], at: string): Promise<void> {
  await db
    .prepare(
      "INSERT INTO weather_forecasts (place_id, fetched_at, attempted_at, error, points) VALUES (?, ?, ?, NULL, ?) " +
        "ON CONFLICT(place_id) DO UPDATE SET fetched_at = excluded.fetched_at, attempted_at = excluded.attempted_at, error = NULL, points = excluded.points",
    )
    .bind(placeId, at, at, packPoints(points))
    .run();
}

export async function writeForecastError(db: D1Database, placeId: number, message: string): Promise<void> {
  await db.prepare("UPDATE weather_forecasts SET error = ? WHERE place_id = ?").bind(message.slice(0, 300), placeId).run();
}

interface HourRow {
  place_id: number;
  at: number;
  pressure: number | null;
  temperature: number | null;
  weather: WeatherKind | null;
  precipitation: number | null;
  humidity: number | null;
  is_day: number | null;
  resolution: string;
}

const toHour = (r: HourRow): HourPoint => ({
  at: r.at * 1000,
  pressure: r.pressure,
  temperature: r.temperature,
  weather: r.weather,
  precipitation: r.precipitation,
  humidity: r.humidity,
  isDay: r.is_day === null ? null : r.is_day === 1,
  resolution: r.resolution === "coarse" ? "coarse" : "fine",
});

/** 履歴を読む(from 以上 to 未満、UTC ミリ秒) */
export async function readHours(db: D1Database, placeIds: readonly number[], from: number, to: number): Promise<Map<number, HourPoint[]>> {
  const result = new Map<number, HourPoint[]>(placeIds.map((id) => [id, []]));
  if (placeIds.length === 0) return result;
  const rows = await db
    .prepare(
      "SELECT place_id, at, pressure, temperature, weather, precipitation, humidity, is_day, resolution FROM weather_hours " +
        `WHERE place_id IN (${placeIds.map(() => "?").join(",")}) AND at >= ? AND at < ? ORDER BY place_id, at`,
    )
    .bind(...placeIds, Math.floor(from / 1000), Math.floor(to / 1000))
    .all<HourRow>();
  for (const r of rows.results) result.get(r.place_id)?.push(toHour(r));
  return result;
}

function sameHour(a: HourPoint, b: HourPoint): boolean {
  return (
    a.pressure === b.pressure &&
    a.temperature === b.temperature &&
    a.weather === b.weather &&
    a.precipitation === b.precipitation &&
    a.humidity === b.humidity &&
    a.isDay === b.isDay &&
    a.resolution === b.resolution
  );
}

/** 過ぎた時間の値を履歴に残す。内容が変わった時間だけ書く(D1 の書き込みの節約) */
export async function saveHours(db: D1Database, placeId: number, points: readonly HourPoint[]): Promise<number> {
  if (points.length === 0) return 0;
  const from = points[0]!.at;
  const to = points[points.length - 1]!.at + 1;
  const existing = new Map(((await readHours(db, [placeId], from, to)).get(placeId) ?? []).map((p) => [p.at, p]));
  const changed = points.filter((p) => {
    const old = existing.get(p.at);
    return !old || !sameHour(old, p);
  });
  if (changed.length === 0) return 0;
  await db.batch(
    changed.map((p) =>
      db
        .prepare(
          "INSERT INTO weather_hours (place_id, at, pressure, temperature, weather, precipitation, humidity, is_day, resolution) " +
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(place_id, at) DO UPDATE SET pressure = excluded.pressure, " +
            "temperature = excluded.temperature, weather = excluded.weather, precipitation = excluded.precipitation, " +
            "humidity = excluded.humidity, is_day = excluded.is_day, resolution = excluded.resolution",
        )
        .bind(
          placeId,
          p.at / 1000,
          p.pressure,
          p.temperature,
          p.weather,
          p.precipitation,
          p.humidity,
          p.isDay === null ? null : p.isDay ? 1 : 0,
          p.resolution,
        ),
    ),
  );
  return changed.length;
}

// ---- 使う人ごとの状態 ----

export interface UserState {
  userId: number;
  placeId: number | null;
  learned: LearnedThresholds;
  dailySentOn: string | null;
}

interface UserRow {
  user_id: number;
  place_id: number | null;
  learned_drop: number | null;
  learned_drop_from: string | null;
  learned_rise: number | null;
  learned_rise_from: string | null;
  daily_sent_on: string | null;
}

const toUserState = (r: UserRow): UserState => ({
  userId: r.user_id,
  placeId: r.place_id,
  learned: { drop: r.learned_drop, dropFrom: r.learned_drop_from, rise: r.learned_rise, riseFrom: r.learned_rise_from },
  dailySentOn: r.daily_sent_on,
});

const USER_COLUMNS = "user_id, place_id, learned_drop, learned_drop_from, learned_rise, learned_rise_from, daily_sent_on";

export async function markDailySent(db: D1Database, userId: number, day: string): Promise<void> {
  await db.prepare("UPDATE weather_users SET daily_sent_on = ? WHERE user_id = ?").bind(day, userId).run();
}

/** 本人の状態(初めてなら作る) */
export async function ensureUser(db: D1Database, userId: number): Promise<UserState> {
  const select = () => db.prepare(`SELECT ${USER_COLUMNS} FROM weather_users WHERE user_id = ?`).bind(userId).first<UserRow>();
  let row = await select();
  if (!row) {
    await db.prepare("INSERT INTO weather_users (user_id, updated_at) VALUES (?, ?) ON CONFLICT(user_id) DO NOTHING").bind(userId, nowIso()).run();
    row = await select();
  }
  if (!row) throw new Error("使う人の状態を作れませんでした");
  return toUserState(row);
}

/** この機能を使ったことのある人(通知と、記録のタブに使う) */
export async function listUsers(db: D1Database): Promise<UserState[]> {
  const rows = await db.prepare(`SELECT ${USER_COLUMNS} FROM weather_users ORDER BY user_id`).all<UserRow>();
  return rows.results.map(toUserState);
}

/** 選んでいる地点を変え、切り替えの履歴に残す */
export async function selectPlace(db: D1Database, userId: number, placeId: number, at: Date = new Date()): Promise<void> {
  const iso = at.toISOString();
  await db.batch([
    db.prepare("UPDATE weather_users SET place_id = ?, updated_at = ? WHERE user_id = ?").bind(placeId, iso, userId),
    db
      .prepare("INSERT INTO weather_place_log (user_id, at, place_id) VALUES (?, ?, ?) ON CONFLICT(user_id, at) DO UPDATE SET place_id = excluded.place_id")
      .bind(userId, iso, placeId),
  ]);
}

export async function readPlaceLog(db: D1Database, userId: number): Promise<{ at: number; placeId: number }[]> {
  const rows = await db
    .prepare("SELECT at, place_id FROM weather_place_log WHERE user_id = ? ORDER BY at")
    .bind(userId)
    .all<{ at: string; place_id: number }>();
  return rows.results.map((r) => ({ at: Date.parse(r.at), placeId: r.place_id }));
}

export async function setLearned(
  db: D1Database,
  userId: number,
  kind: "drop" | "rise",
  value: number | null,
  from: string | null,
): Promise<void> {
  const column = kind === "drop" ? "learned_drop" : "learned_rise";
  await db
    .prepare(`UPDATE weather_users SET ${column} = ?, ${column}_from = ?, updated_at = ? WHERE user_id = ?`)
    .bind(value, value === null ? null : from, nowIso(), userId)
    .run();
}

// ---- 症状のボタン ----

/** 本人のボタン(初めてなら初期値の4つを作る) */
export async function listSymptoms(db: D1Database, userId: number): Promise<Symptom[]> {
  const read = () =>
    db
      .prepare("SELECT id, label FROM weather_symptoms WHERE user_id = ? AND deleted_at IS NULL ORDER BY sort, id")
      .bind(userId)
      .all<{ id: number; label: string }>();
  let rows = await read();
  if (rows.results.length === 0) {
    const any = await db.prepare("SELECT 1 AS x FROM weather_symptoms WHERE user_id = ? LIMIT 1").bind(userId).first();
    // すべて消した人には、初期値を作り直さない
    if (any) return [];
    const now = nowIso();
    await db.batch(
      DEFAULT_SYMPTOMS.map((label, i) =>
        db.prepare("INSERT INTO weather_symptoms (user_id, label, sort, created_at) VALUES (?, ?, ?, ?)").bind(userId, label, i + 1, now),
      ),
    );
    rows = await read();
  }
  return rows.results.map((r) => ({ id: r.id, label: r.label }));
}

export async function addSymptom(db: D1Database, userId: number, label: string): Promise<void> {
  await db
    .prepare(
      "INSERT INTO weather_symptoms (user_id, label, sort, created_at) VALUES (?, ?, (SELECT COALESCE(MAX(sort), 0) + 1 FROM weather_symptoms WHERE user_id = ?), ?)",
    )
    .bind(userId, label, userId, nowIso())
    .run();
}

export async function renameSymptom(db: D1Database, userId: number, id: number, label: string): Promise<void> {
  await db.prepare("UPDATE weather_symptoms SET label = ? WHERE id = ? AND user_id = ?").bind(label, id, userId).run();
}

export async function deleteSymptom(db: D1Database, userId: number, id: number): Promise<void> {
  await db.prepare("UPDATE weather_symptoms SET deleted_at = ? WHERE id = ? AND user_id = ?").bind(nowIso(), id, userId).run();
}

export async function reorderSymptoms(db: D1Database, userId: number, ids: readonly number[]): Promise<void> {
  if (ids.length === 0) return;
  await db.batch(
    ids.map((id, i) => db.prepare("UPDATE weather_symptoms SET sort = ? WHERE id = ? AND user_id = ?").bind(i + 1, id, userId)),
  );
}

// ---- 症状の記録 ----

interface RecordRow {
  id: number;
  user_id: number;
  symptom_id: number;
  symptom_label: string;
  started_at: string;
  pressed_at: string;
  confirmed_at: string;
  ended_at: string | null;
  end_reason: SymptomRecord["endReason"];
  severity: number | null;
  medicine: number | null;
  place_id: number | null;
  pressure: number | null;
  change3h: number | null;
  change6h: number | null;
}

const RECORD_COLUMNS =
  "id, user_id, symptom_id, symptom_label, started_at, pressed_at, confirmed_at, ended_at, end_reason, severity, medicine, place_id, pressure, change3h, change6h";

function toRecord(r: RecordRow, names: Map<number, string>): SymptomRecord {
  return {
    id: r.id,
    userId: r.user_id,
    symptomId: r.symptom_id,
    symptomLabel: r.symptom_label,
    startedAt: r.started_at,
    pressedAt: r.pressed_at,
    confirmedAt: r.confirmed_at,
    endedAt: r.ended_at,
    endReason: r.end_reason,
    severity: r.severity,
    medicine: r.medicine === null ? null : r.medicine === 1,
    placeId: r.place_id,
    placeName: r.place_id === null ? null : (names.get(r.place_id) ?? null),
    pressure: r.pressure,
    change3h: r.change3h,
    change6h: r.change6h,
  };
}

/** 「治った」が押されないまま3時間たった記録を、終わったことにする(画面を開いたときと定期実行で行う) */
export async function closeExpired(db: D1Database, now: Date): Promise<void> {
  await db
    .prepare(
      "UPDATE weather_records SET ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', confirmed_at, '+3 hours'), end_reason = 'auto', updated_at = ? " +
        "WHERE ended_at IS NULL AND confirmed_at <= ?",
    )
    .bind(now.toISOString(), new Date(now.getTime() - AUTO_END_MS).toISOString())
    .run();
}

export async function getRecord(db: D1Database, id: number): Promise<SymptomRecord | null> {
  const row = await db.prepare(`SELECT ${RECORD_COLUMNS} FROM weather_records WHERE id = ?`).bind(id).first<RecordRow>();
  return row ? toRecord(row, await placeNames(db)) : null;
}

export async function activeRecords(db: D1Database, userId: number): Promise<SymptomRecord[]> {
  const rows = await db
    .prepare(`SELECT ${RECORD_COLUMNS} FROM weather_records WHERE user_id = ? AND ended_at IS NULL ORDER BY started_at`)
    .bind(userId)
    .all<RecordRow>();
  if (rows.results.length === 0) return [];
  const names = await placeNames(db);
  return rows.results.map((r) => toRecord(r, names));
}

/** 記録の一覧(from 以降に始まったもの。新しい順) */
export async function listRecords(db: D1Database, userId: number, from: string | null, limit = 500): Promise<SymptomRecord[]> {
  const rows = await db
    .prepare(
      `SELECT ${RECORD_COLUMNS} FROM weather_records WHERE user_id = ? AND started_at >= ? ORDER BY started_at DESC LIMIT ?`,
    )
    .bind(userId, from ?? "", limit)
    .all<RecordRow>();
  const names = await placeNames(db);
  return rows.results.map((r) => toRecord(r, names));
}

export interface NewRecord {
  userId: number;
  symptomId: number;
  symptomLabel: string;
  startedAt: string;
  /** ボタンを押した時刻(省略すると startedAt。グラフで前の時刻を選んで記録したときは、押した今の時刻) */
  pressedAt?: string;
  placeId: number | null;
  pressure: number | null;
  change3h: number | null;
  change6h: number | null;
}

export async function insertRecord(db: D1Database, r: NewRecord): Promise<number> {
  const now = nowIso();
  const row = await db
    .prepare(
      "INSERT INTO weather_records (user_id, symptom_id, symptom_label, started_at, pressed_at, confirmed_at, place_id, pressure, change3h, change6h, created_at, updated_at) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id",
    )
    .bind(r.userId, r.symptomId, r.symptomLabel, r.startedAt, r.pressedAt ?? r.startedAt, r.pressedAt ?? r.startedAt, r.placeId, r.pressure, r.change3h, r.change6h, now, now)
    .first<{ id: number }>();
  if (!row) throw new Error("記録を保存できませんでした");
  return row.id;
}

export interface RecordPatch {
  startedAt?: string;
  confirmedAt?: string;
  endedAt?: string | null;
  endReason?: SymptomRecord["endReason"];
  severity?: number | null;
  medicine?: boolean | null;
  pressure?: number | null;
  change3h?: number | null;
  change6h?: number | null;
}

const PATCH_COLUMNS: Record<keyof RecordPatch, string> = {
  startedAt: "started_at",
  confirmedAt: "confirmed_at",
  endedAt: "ended_at",
  endReason: "end_reason",
  severity: "severity",
  medicine: "medicine",
  pressure: "pressure",
  change3h: "change3h",
  change6h: "change6h",
};

export async function updateRecord(db: D1Database, userId: number, id: number, patch: RecordPatch): Promise<void> {
  const entries = (Object.keys(patch) as (keyof RecordPatch)[]).filter((k) => patch[k] !== undefined);
  if (entries.length === 0) return;
  const values = entries.map((k) => {
    const v = patch[k];
    return typeof v === "boolean" ? (v ? 1 : 0) : (v ?? null);
  });
  await db
    .prepare(
      `UPDATE weather_records SET ${entries.map((k) => `${PATCH_COLUMNS[k]} = ?`).join(", ")}, updated_at = ? WHERE id = ? AND user_id = ?`,
    )
    .bind(...values, nowIso(), id, userId)
    .run();
}

export async function deleteRecord(db: D1Database, userId: number, id: number): Promise<void> {
  await db.prepare("DELETE FROM weather_records WHERE id = ? AND user_id = ?").bind(id, userId).run();
}

// ---- 気象庁の週間予報 ----

export interface PlaceJma {
  placeId: number;
  latitude: number;
  longitude: number;
  office: string | null;
  weekArea: string | null;
  checkedAt: string | null;
}

/** 地点(削除していないもの)の、気象庁の区域との結び付け */
export async function listPlaceJma(db: D1Database): Promise<PlaceJma[]> {
  const rows = await db
    .prepare("SELECT id, latitude, longitude, jma_office, jma_week_area, jma_checked_at FROM weather_places WHERE deleted_at IS NULL ORDER BY sort, id")
    .all<{ id: number; latitude: number; longitude: number; jma_office: string | null; jma_week_area: string | null; jma_checked_at: string | null }>();
  return rows.results.map((r) => ({
    placeId: r.id,
    latitude: r.latitude,
    longitude: r.longitude,
    office: r.jma_office,
    weekArea: r.jma_week_area,
    checkedAt: r.jma_checked_at,
  }));
}

export async function setPlaceJma(db: D1Database, placeId: number, area: { office: string; weekArea: string } | null, at: string): Promise<void> {
  await db
    .prepare("UPDATE weather_places SET jma_office = ?, jma_week_area = ?, jma_checked_at = ? WHERE id = ?")
    .bind(area?.office ?? null, area?.weekArea ?? null, at, placeId)
    .run();
}

export interface StoredJmaWeek {
  fetchedAt: string | null;
  attemptedAt: string | null;
  error: string | null;
  data: Record<string, JmaWeek> | null;
}

export async function readJmaWeeks(db: D1Database, offices: readonly string[]): Promise<Map<string, StoredJmaWeek>> {
  const result = new Map<string, StoredJmaWeek>();
  if (offices.length === 0) return result;
  const rows = await db
    .prepare(`SELECT office, fetched_at, attempted_at, error, data FROM weather_jma_week WHERE office IN (${offices.map(() => "?").join(",")})`)
    .bind(...offices)
    .all<{ office: string; fetched_at: string | null; attempted_at: string | null; error: string | null; data: string | null }>();
  for (const r of rows.results) {
    result.set(r.office, {
      fetchedAt: r.fetched_at,
      attemptedAt: r.attempted_at,
      error: r.error,
      data: r.data ? (JSON.parse(r.data) as Record<string, JmaWeek>) : null,
    });
  }
  return result;
}

export async function markJmaAttempt(db: D1Database, office: string, at: string): Promise<void> {
  await db
    .prepare("INSERT INTO weather_jma_week (office, attempted_at) VALUES (?, ?) ON CONFLICT(office) DO UPDATE SET attempted_at = excluded.attempted_at")
    .bind(office, at)
    .run();
}

export async function writeJmaWeek(db: D1Database, office: string, data: Record<string, JmaWeek>, at: string): Promise<void> {
  await db
    .prepare("UPDATE weather_jma_week SET fetched_at = ?, error = NULL, data = ? WHERE office = ?")
    .bind(at, JSON.stringify(data), office)
    .run();
}

export async function writeJmaError(db: D1Database, office: string, message: string): Promise<void> {
  await db.prepare("UPDATE weather_jma_week SET error = ? WHERE office = ?").bind(message.slice(0, 300), office).run();
}
