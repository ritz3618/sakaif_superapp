/**
 * 予約した通知の保存と取り出し(Durable Object の中の SQLite)。
 * Durable Object 本体(notification-timer.ts)から切り離して、Node のテストで本物の SQL を確かめられるようにしている。
 *
 * - timers: 送る前の予約。キーごとに1つ(同じキーで予約し直すと、前の予約を置き換える。休憩のタイマーを押し直したときなど)。
 * - deliveries: 送った結果と、端末が受け取った時刻(届く速さを確かめるため)。新しいものから DELIVERY_KEEP 件だけ残す。
 * - 文面のパターンが複数あるときは、予約の時点で1つ選ぶ。同じキーで直前に送ったパターンは避ける
 *   (さぶろーの文面の決まり。予約した通知は通知の一覧を通さないので、直前のパターンは deliveries から読む)。
 */
import { pickPattern } from "../../shared/messages";

/** Durable Object の ctx.storage.sql の、ここで使う形だけ */
export interface TimerSql {
  exec<T extends Record<string, SqlStorageValue>>(query: string, ...bindings: unknown[]): { toArray(): T[] };
}

/** 端末に送る中身(push/sender.ts の NotificationPayload と同じ形) */
export interface TimerPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
}

export interface TimerRequest {
  /** 同じ人の中で一意なキー。同じキーの予約は置き換わる */
  key: string;
  userId: number;
  /** 送る時刻(ミリ秒) */
  fireAt: number;
  /** 送る中身。文面のパターンごとに1つ(1つだけでもよい) */
  payloads: readonly TimerPayload[];
  /** 届けられないまま、この秒数を過ぎたら捨ててよい(Web Push の TTL) */
  ttlSeconds: number;
}

export interface DueTimer extends Omit<TimerRequest, "payloads"> {
  payload: TimerPayload;
  /** 送った結果を残す行の ID。端末が受け取ったら、この ID で時刻を返してくる */
  deliveryId: string;
}

export interface DeliveryRow {
  id: string;
  key: string;
  dueAt: number;
  sentAt: number | null;
  /** 送れた端末の数 */
  sentOk: number;
  /** 送ろうとした端末の数 */
  devices: number;
  detail: string | null;
  receivedAt: number | null;
}

/** 残す送った結果の件数 */
export const DELIVERY_KEEP = 50;

/** 書き込みの SQL を実行する(結果を最後まで読んで、確実に実行を終える) */
function run(sql: TimerSql, query: string, ...bindings: unknown[]): void {
  sql.exec(query, ...bindings).toArray();
}

export function ensureTimerTables(sql: TimerSql): void {
  run(
    sql,
    "CREATE TABLE IF NOT EXISTS timers (key TEXT PRIMARY KEY, user_id INTEGER NOT NULL, fire_at INTEGER NOT NULL, payload TEXT NOT NULL, ttl INTEGER NOT NULL)",
  );
  run(sql, "CREATE INDEX IF NOT EXISTS timers_fire_at ON timers(fire_at)");
  run(
    sql,
    "CREATE TABLE IF NOT EXISTS deliveries (id TEXT PRIMARY KEY, key TEXT NOT NULL, due_at INTEGER NOT NULL, sent_at INTEGER, " +
      "sent_ok INTEGER NOT NULL DEFAULT 0, devices INTEGER NOT NULL DEFAULT 0, detail TEXT, received_at INTEGER)",
  );
  run(sql, "CREATE INDEX IF NOT EXISTS deliveries_due_at ON deliveries(due_at)");
  addColumnIfMissing(sql, "timers", "variant", "INTEGER NOT NULL DEFAULT 0");
  addColumnIfMissing(sql, "deliveries", "variant", "INTEGER");
  run(sql, "CREATE INDEX IF NOT EXISTS deliveries_key_due_at ON deliveries(key, due_at)");
}

/** あとから足した列を、まだ無ければ足す(Durable Object の表には、D1 のようなマイグレーションの仕組みが無いため) */
function addColumnIfMissing(sql: TimerSql, table: string, column: string, type: string): void {
  const columns = sql.exec<{ name: string }>(`PRAGMA table_info(${table})`).toArray();
  if (!columns.some((c) => c.name === column)) run(sql, `ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
}

/** 同じキーで直前に送った文面のパターン */
function lastVariant(sql: TimerSql, key: string): number | null {
  const row = sql
    .exec<{ variant: number | null }>("SELECT variant FROM deliveries WHERE key = ? ORDER BY due_at DESC LIMIT 1", key)
    .toArray()[0];
  return row?.variant ?? null;
}

/** 予約する(同じキーなら置き換える)。文面のパターンを1つ選んで、その番号を返す */
export function putTimer(sql: TimerSql, request: TimerRequest, random: () => number = Math.random): number {
  if (request.payloads.length === 0) throw new Error("送る中身がありません");
  const variant = pickPattern(request.payloads.length, lastVariant(sql, request.key), random);
  run(
    sql,
    "INSERT INTO timers (key, user_id, fire_at, payload, ttl, variant) VALUES (?, ?, ?, ?, ?, ?) " +
      "ON CONFLICT(key) DO UPDATE SET user_id = excluded.user_id, fire_at = excluded.fire_at, payload = excluded.payload, " +
      "ttl = excluded.ttl, variant = excluded.variant",
    request.key,
    request.userId,
    request.fireAt,
    JSON.stringify(request.payloads[variant]),
    request.ttlSeconds,
    variant,
  );
  return variant;
}

/** 予約を取り消す。取り消せたら true */
export function deleteTimer(sql: TimerSql, key: string): boolean {
  return sql.exec<{ key: string }>("DELETE FROM timers WHERE key = ? RETURNING key", key).toArray().length > 0;
}

/** いちばん早い予約の時刻(無ければ null)。アラームはこの時刻に合わせる */
export function nextFireAt(sql: TimerSql): number | null {
  const row = sql.exec<{ at: number | null }>("SELECT MIN(fire_at) AS at FROM timers").toArray()[0];
  return row?.at ?? null;
}

export function getTimer(sql: TimerSql, key: string): { key: string; fireAt: number } | null {
  const row = sql.exec<{ key: string; fire_at: number }>("SELECT key, fire_at FROM timers WHERE key = ?", key).toArray()[0];
  return row ? { key: row.key, fireAt: row.fire_at } : null;
}

/**
 * 時刻が来た予約を取り出して消し、送った結果の行を作る。
 * 送る前に消すので、送ったあとで処理が失敗してアラームがやり直されても、同じ通知を2回送らない
 * (休憩の通知は、遅れて2回届くより、1回も届かないほうがまし。Claude の判断)。
 */
export function takeDueTimers(sql: TimerSql, now: number, newId: () => string): DueTimer[] {
  const rows = sql
    .exec<{ key: string; user_id: number; fire_at: number; payload: string; ttl: number; variant: number }>(
      "DELETE FROM timers WHERE fire_at <= ? RETURNING key, user_id, fire_at, payload, ttl, variant",
      now,
    )
    .toArray();
  return rows
    .sort((a, b) => a.fire_at - b.fire_at)
    .map((r) => {
      const deliveryId = newId();
      run(sql, "INSERT INTO deliveries (id, key, due_at, variant) VALUES (?, ?, ?, ?)", deliveryId, r.key, r.fire_at, r.variant);
      return {
        key: r.key,
        userId: r.user_id,
        fireAt: r.fire_at,
        payload: JSON.parse(r.payload) as TimerPayload,
        ttlSeconds: r.ttl,
        deliveryId,
      };
    });
}

/** 送った結果を残し、古い結果を消す */
export function recordSent(sql: TimerSql, id: string, result: { sentAt: number; sentOk: number; devices: number; detail: string | null }): void {
  run(
    sql,
    "UPDATE deliveries SET sent_at = ?, sent_ok = ?, devices = ?, detail = ? WHERE id = ?",
    result.sentAt,
    result.sentOk,
    result.devices,
    result.detail,
    id,
  );
  run(
    sql,
    "DELETE FROM deliveries WHERE due_at < (SELECT due_at FROM deliveries ORDER BY due_at DESC LIMIT 1 OFFSET ?)",
    DELIVERY_KEEP - 1,
  );
}

/** 端末が受け取った時刻を残す(最初の1台の時刻だけ)。知らない ID なら false */
export function recordReceived(sql: TimerSql, id: string, receivedAt: number): boolean {
  return (
    sql
      .exec<{ id: string }>("UPDATE deliveries SET received_at = COALESCE(received_at, ?) WHERE id = ? RETURNING id", receivedAt, id)
      .toArray().length > 0
  );
}

export function listDeliveries(sql: TimerSql, limit: number): DeliveryRow[] {
  return sql
    .exec<{
      id: string;
      key: string;
      due_at: number;
      sent_at: number | null;
      sent_ok: number;
      devices: number;
      detail: string | null;
      received_at: number | null;
    }>("SELECT id, key, due_at, sent_at, sent_ok, devices, detail, received_at FROM deliveries ORDER BY due_at DESC LIMIT ?", limit)
    .toArray()
    .map((r) => ({
      id: r.id,
      key: r.key,
      dueAt: r.due_at,
      sentAt: r.sent_at,
      sentOk: r.sent_ok,
      devices: r.devices,
      detail: r.detail,
      receivedAt: r.received_at,
    }));
}
