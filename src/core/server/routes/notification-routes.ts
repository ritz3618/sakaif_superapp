/**
 * 通知の一覧のAPI(/api/core/notifications)。引き継ぎメモ 11 節(2026-12-01 ユーザー決定)。
 * - 出すのは、その人に送れた通知(履歴の状態が sent)だけ。保留・重複・オフで送らなかったものは、もともと履歴に無い。
 *   届かなかったもの(failed)とテスト通知は出さない。
 * - 新しい順に 50 件ずつ。履歴は今と同じく 90 日で消える(定期実行が消す)。
 * - 未読: 一覧を開いた時点で、全部を既読にする(本人ごとに、最後に見た通知の ID を1つ持つ)。
 */
import type { Hono } from "hono";
import { APP_INFO } from "../../shared/app";
import type { NotificationListItem, NotificationListResponse } from "../../shared/api-types";
import type { FeatureMeta } from "../../shared/feature";
import type { AppBindings } from "../env";
import { CORE_FEATURE_ID, CORE_TEST_TYPE } from "../notify";

const PAGE_SIZE = 50;

/** 一覧に出す通知の条件(SQL の WHERE の続き。値は user_id、機能ID、テストの種類の順) */
const LISTED = "user_id = ? AND status = 'sent' AND NOT (feature_id = ? AND type = ?)";

async function lastSeenId(db: D1Database, userId: number): Promise<number> {
  const row = await db
    .prepare("SELECT last_seen_id FROM core_notification_seen WHERE user_id = ?")
    .bind(userId)
    .first<{ last_seen_id: number }>();
  return row?.last_seen_id ?? 0;
}

/**
 * 数える未読の上限。ボタンには「9+」までしか出さないので、それより多くは数えない
 * (ウィジェットの更新のたびに数えるため、一覧を開かない人の未読が増えても、読み取り行数が増えないようにする。2026-12-20)。
 */
export const UNREAD_COUNT_LIMIT = 100;

/** 未読の数(ホームの通知ボタンに出す。UNREAD_COUNT_LIMIT で頭打ち) */
export async function unreadNotificationCount(db: D1Database, userId: number): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM (SELECT 1 FROM core_notification_log WHERE ${LISTED} AND id > ` +
        `COALESCE((SELECT last_seen_id FROM core_notification_seen WHERE user_id = ?), 0) LIMIT ${UNREAD_COUNT_LIMIT})`,
    )
    .bind(userId, CORE_FEATURE_ID, CORE_TEST_TYPE, userId)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/** 「開く」ボタンの文字。機能の画面なら「〇〇を開く」、設定なら「設定を開く」 */
export function linkLabelFor(url: string | null, features: readonly FeatureMeta[]): string | null {
  if (!url) return null;
  if (url.startsWith("/settings/") || /^\/[^/]+\/settings\//.test(url)) return "設定を開く";
  if (url === "/") return "ホームを開く";
  const id = url.split("/")[1] ?? "";
  const feature = features.find((f) => f.id === id);
  return feature ? `${feature.name}を開く` : "開く";
}

export function registerNotificationRoutes(app: Hono<AppBindings>, features: readonly FeatureMeta[]): void {
  app.get("/api/core/notifications", async (c) => {
    const user = c.get("user");
    const db = c.env.DB;
    const before = Number(c.req.query("before") ?? 0) || 0;
    const [rows, seen] = await Promise.all([
      db
        .prepare(
          `SELECT id, feature_id, title, body, url, created_at FROM core_notification_log WHERE ${LISTED}` +
            (before > 0 ? " AND id < ?" : "") +
            " ORDER BY id DESC LIMIT ?",
        )
        .bind(user.id, CORE_FEATURE_ID, CORE_TEST_TYPE, ...(before > 0 ? [before] : []), PAGE_SIZE + 1)
        .all<{ id: number; feature_id: string; title: string; body: string; url: string | null; created_at: string }>(),
      lastSeenId(db, user.id),
    ]);
    const items = rows.results.slice(0, PAGE_SIZE).map((r): NotificationListItem => {
      const feature = features.find((f) => f.id === r.feature_id);
      return {
        id: r.id,
        featureName: feature?.name ?? (r.feature_id === CORE_FEATURE_ID ? APP_INFO.name : r.feature_id),
        color: feature?.color ?? APP_INFO.color,
        title: r.title,
        body: r.body,
        url: r.url,
        linkLabel: linkLabelFor(r.url, features),
        createdAt: r.created_at,
      };
    });
    return c.json<NotificationListResponse>({ items, lastSeenId: seen, hasMore: rows.results.length > PAGE_SIZE });
  });

  /** 一覧を開いたときに呼ぶ。渡された ID(一覧の最新)までを既読にする(戻ることはない) */
  app.post("/api/core/notifications/seen", async (c) => {
    const user = c.get("user");
    const { id } = await c.req.json<{ id?: unknown }>();
    if (typeof id !== "number" || !Number.isInteger(id) || id < 0) return c.json({ error: "ID が正しくありません" }, 400);
    await c.env.DB.prepare(
      "INSERT INTO core_notification_seen (user_id, last_seen_id, updated_at) VALUES (?, ?, ?) " +
        "ON CONFLICT(user_id) DO UPDATE SET last_seen_id = MAX(core_notification_seen.last_seen_id, excluded.last_seen_id), " +
        "updated_at = excluded.updated_at",
    )
      .bind(user.id, id, new Date().toISOString())
      .run();
    return c.json({ ok: true });
  });
}
