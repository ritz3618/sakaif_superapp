/**
 * 通知の入口。機能は「誰に、どの種類の通知を、何を載せて送るか」だけを渡す。
 * 次のことは、ここ(共通部分)で行う。
 *   - ユーザーごと・機能ごとのオン/オフ(エラー通知は、ユーザーごとの「エラー通知を受け取る」)
 *   - 通知を避ける時間帯(夫婦共通)。時間帯の間は送らずに「保留」を返す。
 *     機能は5分おきに同じ判定を繰り返すので、時間帯が明けた最初の回に送られる(1回だけ)。
 *   - 同じ通知の重複防止(dedupeKey が同じで、送信済みなら送らない)
 *   - 送信履歴の記録
 *   - 文面の組み立て(2026-12-01 ユーザー決定。引き継ぎメモ 11 節)。機能が values(差し込む値)を渡すと、
 *     その種類の文面の型(機能の messages)からタイトルと本文を作る。本文のパターンはランダムに選び、
 *     同じ種類の直前のパターンは避ける。1回の通知で複数の人に送るときは、全員に同じ文面を送る。
 *     型が無い種類は、渡された title・body をそのまま送る。
 */
import { NAMESPACE_CORE, featureNotifySetting, isWithinTimeRanges, type TimeRange } from "../shared/settings";
import { CORE_SETTINGS } from "../shared/settings";
import {
  MissingMessageValueError,
  missingValues,
  pickPattern,
  renderMessage,
  type MessageTemplate,
  type MessageValues,
} from "../shared/messages";
import { coreMessages } from "./messages";
import { sendToSubscriptions, subscriptionsForUsers, type NotificationPayload, type SendResult } from "./push/sender";
import { findSettingDef, readSetting, readUserSettingForUsers, type SettingsNamespace } from "./settings";
import { jstMinuteOfDay } from "./time";

/** 共通部分が送る通知の「機能ID」 */
export const CORE_FEATURE_ID = NAMESPACE_CORE;
export const CORE_ERROR_TYPE = "error";
export const CORE_TEST_TYPE = "test";

interface NotifyRequestBase {
  /** 通知の種類(機能の宣言 notifications の type) */
  type: string;
  /** "all" は登録済みの全員。ユーザーIDの配列で個別に指定もできる。 */
  to: "all" | readonly number[];
  /** 同じキーの通知は、そのユーザーに送信済みなら二度と送らない(例: "<判定の種類>:<最後の記録のID>") */
  dedupeKey?: string;
  /** true なら、通知を避ける時間帯でも送る(テスト通知など) */
  ignoreQuietHours?: boolean;
  /** 通知をタップしたときと、通知の一覧の「開く」ボタンで開くパス(例: "/<機能ID>/") */
  url?: string;
  /** 同じ tag の通知は、端末上で新しいものに置き換わる */
  tag?: string;
}

/**
 * 通知の中身は、次のどちらか。
 * - values: 文面の型に差し込む値(名前 → 文字列)。その種類の型(機能の messages)から、タイトルと本文を作る。
 * - title と body: そのまま送る(型が無い種類や、型が合わない特別な場合)。
 */
export type NotifyRequest = NotifyRequestBase &
  ({ values: MessageValues; title?: undefined; body?: undefined } | { title: string; body: string; values?: undefined });

/** 共通部分が内部で使う形(機能IDつき) */
export type CoreNotifyRequest = NotifyRequest & {
  featureId: string;
};

export type NotifyOutcome =
  | "sent" // 1台以上の端末に届けた
  | "failed" // 送ろうとしたが、すべての端末で失敗した
  | "deferred_quiet" // 通知を避ける時間帯のため保留(次の判定で送られる)
  | "disabled" // 本人が通知をオフにしている
  | "duplicate" // 同じ通知を送信済み
  | "no_device"; // 通知を受け取る端末が登録されていない

export interface NotifyUserResult {
  userId: number;
  outcome: NotifyOutcome;
  sends: SendResult[];
}

/** 1人分の判定(テストしやすいように、データの読み書きから切り離している)。 */
export function decideNotification(input: {
  enabled: boolean;
  quiet: boolean;
  alreadySent: boolean;
  deviceCount: number;
}): "send" | Exclude<NotifyOutcome, "sent" | "failed"> {
  if (!input.enabled) return "disabled";
  if (input.alreadySent) return "duplicate";
  if (input.quiet) return "deferred_quiet";
  if (input.deviceCount === 0) return "no_device";
  return "send";
}

/** 機能ID と通知の種類から、文面の型を探す */
export type MessageLookup = (featureId: string, type: string) => MessageTemplate | undefined;

/** 機能の messages(server.ts で宣言したもの)と共通部分の型から、型を探す関数を作る */
export function messageLookup(features: readonly { meta: { id: string }; server: { messages?: Readonly<Record<string, MessageTemplate>> } }[]): MessageLookup {
  return (featureId, type) => {
    if (featureId === CORE_FEATURE_ID) return (coreMessages as Readonly<Record<string, MessageTemplate>>)[type];
    return features.find((f) => f.meta.id === featureId)?.server.messages?.[type];
  };
}

export interface NotifyDeps {
  db: D1Database;
  registry: readonly SettingsNamespace[];
  /** 文面の型を探す関数(省略時は、共通部分の型だけ) */
  messages?: MessageLookup;
  now?: Date;
  /** パターンを選ぶ乱数(テスト用) */
  random?: () => number;
}

/** 同じ種類の通知で、直前に使った本文のパターン */
async function lastPattern(db: D1Database, featureId: string, type: string): Promise<number | null> {
  const row = await db
    .prepare(
      "SELECT variant FROM core_notification_log WHERE feature_id = ? AND type = ? AND variant IS NOT NULL ORDER BY id DESC LIMIT 1",
    )
    .bind(featureId, type)
    .first<{ variant: number }>();
  return row?.variant ?? null;
}

/** 渡された値と型を確かめる(送る前に、足りない値などの誤りを見つける) */
function resolveTemplate(deps: NotifyDeps, request: CoreNotifyRequest): MessageTemplate | null {
  if (request.values === undefined) return null;
  const lookup = deps.messages ?? messageLookup([]);
  const template = lookup(request.featureId, request.type);
  if (!template) throw new Error(`通知の種類 "${request.featureId}/${request.type}" の文面の型がありません`);
  const missing = missingValues(template, request.values);
  if (missing.length > 0) throw new MissingMessageValueError(missing);
  return template;
}

async function recipients(db: D1Database, to: CoreNotifyRequest["to"]): Promise<number[]> {
  if (to !== "all") return [...new Set(to)];
  const rows = await db.prepare("SELECT id FROM core_users ORDER BY id").all<{ id: number }>();
  return rows.results.map((r) => r.id);
}

/** オン/オフの設定(機能ごと、またはエラー通知)をユーザーごとに読む。 */
async function enabledByUser(deps: NotifyDeps, request: CoreNotifyRequest, userIds: number[]): Promise<Map<number, boolean>> {
  let namespace: string;
  let def;
  if (request.featureId === CORE_FEATURE_ID) {
    if (request.type !== CORE_ERROR_TYPE) return new Map(userIds.map((id) => [id, true]));
    namespace = NAMESPACE_CORE;
    def = CORE_SETTINGS.find((d) => d.key === "errorAlerts")!;
  } else {
    namespace = request.featureId;
    def = findSettingDef(deps.registry, namespace, featureNotifySetting("").key);
    if (!def) return new Map(userIds.map((id) => [id, true]));
  }
  const values = await readUserSettingForUsers(deps.db, namespace, def, userIds);
  return new Map(userIds.map((id) => [id, values.get(id) !== false]));
}

async function isQuietNow(deps: NotifyDeps): Promise<boolean> {
  const def = CORE_SETTINGS.find((d) => d.key === "quietHours")!;
  const ranges = (await readSetting(deps.db, NAMESPACE_CORE, def, null)) as TimeRange[];
  return isWithinTimeRanges(jstMinuteOfDay(deps.now ?? new Date()), ranges);
}

async function alreadySentUsers(db: D1Database, dedupeKey: string | undefined, userIds: number[]): Promise<Set<number>> {
  if (!dedupeKey || userIds.length === 0) return new Set();
  const rows = await db
    .prepare(
      `SELECT DISTINCT user_id FROM core_notification_log WHERE dedupe_key = ? AND status = 'sent' AND user_id IN (${userIds.map(() => "?").join(",")})`,
    )
    .bind(dedupeKey, ...userIds)
    .all<{ user_id: number }>();
  return new Set(rows.results.map((r) => r.user_id));
}

export async function notify(deps: NotifyDeps, request: CoreNotifyRequest): Promise<NotifyUserResult[]> {
  const { db } = deps;
  const template = resolveTemplate(deps, request);
  const userIds = await recipients(db, request.to);
  if (userIds.length === 0) return [];

  const [enabled, quiet, sent, subscriptions] = await Promise.all([
    enabledByUser(deps, request, userIds),
    request.ignoreQuietHours ? Promise.resolve(false) : isQuietNow(deps),
    alreadySentUsers(db, request.dedupeKey, userIds),
    subscriptionsForUsers(db, userIds),
  ]);

  const decisions = userIds.map((userId) => {
    const devices = subscriptions.filter((s) => s.user_id === userId);
    const decision = decideNotification({
      enabled: enabled.get(userId) ?? true,
      quiet,
      alreadySent: sent.has(userId),
      deviceCount: devices.length,
    });
    return { userId, devices, decision };
  });

  // 送る人がいるときだけ、文面を作る(パターンを選ぶための読み出しを、重複や保留のときに行わない)
  let pattern: number | null = null;
  let content = { title: request.title ?? "", body: request.body ?? "" };
  if (template && request.values && decisions.some((d) => d.decision === "send")) {
    pattern = pickPattern(template.bodies.length, await lastPattern(db, request.featureId, request.type), deps.random);
    content = renderMessage(template, pattern, request.values);
  }

  const payload: NotificationPayload = { ...content, url: request.url, tag: request.tag };
  const results = await Promise.all(
    decisions.map(async ({ userId, devices, decision }): Promise<NotifyUserResult> => {
      if (decision !== "send") return { userId, outcome: decision, sends: [] };
      const sends = await sendToSubscriptions(db, devices, payload);
      return { userId, outcome: sends.some((s) => s.ok) ? "sent" : "failed", sends };
    }),
  );

  // 送信を試みた分だけ、履歴に残す(保留やオフは記録しない。5分おきに繰り返されるため)。
  const attempted = results.filter((r) => r.outcome === "sent" || r.outcome === "failed");
  if (attempted.length > 0) {
    const now = (deps.now ?? new Date()).toISOString();
    await db.batch(
      attempted.map((r) =>
        db
          .prepare(
            "INSERT INTO core_notification_log (user_id, feature_id, type, dedupe_key, title, body, url, status, sent_count, variant, created_at) " +
              "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
          )
          .bind(
            r.userId,
            request.featureId,
            request.type,
            request.dedupeKey ?? null,
            content.title,
            content.body,
            request.url ?? null,
            r.outcome,
            r.sends.filter((s) => s.ok).length,
            pattern,
            now,
          ),
      ),
    );
  }
  return results;
}

/** 古い送信履歴(90日より前)を消す。 */
export async function pruneNotificationLog(db: D1Database, now: Date): Promise<void> {
  const limit = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000).toISOString();
  await db.prepare("DELETE FROM core_notification_log WHERE created_at < ?").bind(limit).run();
}
