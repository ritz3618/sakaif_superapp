/**
 * iPhone のウィジェット(Scriptable。引き継ぎメモ 12 節)。
 *
 * Cloudflare Access の外(ログイン画面を通らない)に置く口: /api/widget/*
 * - GET /api/widget/script.js      Scriptable の本体。中身はリポジトリと同じで秘密を含まないので、合言葉なしで返す(2026-12-01 ユーザー決定)
 * - GET /api/widget/data           ウィジェットに出す値(合言葉が必要。読み取りだけ、値は最小限)
 * - GET /api/widget/character.png  キャラクターの画像(合言葉が必要)
 * Access の設定では、この3つだけを対象から外す(パス api/widget/* に Bypass。手順は docs/cloudflare-setup.md)。
 * ほかの API は、今までどおり Access のログインが必要(このファイルの登録は、ログイン確認より前に置く)。
 *
 * ログイン済みの人だけが使う口(設定の「ウィジェット」画面): /api/core/widget
 * - 合言葉を作る・作り直す(作った直後に1回だけ返す)・無効にする、押したときの開き方などの人ごとの設定。
 */
import type { Hono } from "hono";
import { CHARACTER_ICON_ID } from "../../shared/app";
import { featurePath, type FeatureMeta } from "../../shared/feature";
import { NAMESPACE_CORE } from "../../shared/settings";
import {
  generateWidgetKey,
  looksLikeWidgetKey,
  normalizeWidgetOptions,
  openTemplate,
  validateWidgetOptions,
  WIDGET_SCRIPT_MARKER,
  type FeatureWidgetData,
  type WidgetOptions,
  type WidgetResponse,
  type WidgetSettingsResponse,
} from "../../shared/widget";
import type { RegisteredFeatureServer } from "../app";
import { ownedSources, sharedData } from "../data";
import type { AppBindings, User } from "../env";
import { featureSettings, type SettingsNamespace } from "../settings";
import { unreadNotificationCount } from "./notification-routes";
import { readDeveloperState } from "./developer-routes";
import widgetScript from "../widget/scriptable-widget.js?raw";

const OPTIONS_KEY = "widgetOptions";
/** 「最後に使われた時刻」の書き込みは、1時間に1回まで(D1 の書き込みを抑える) */
const LAST_USED_INTERVAL_MS = 60 * 60 * 1000;

export async function hashWidgetKey(key: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** 合言葉から、持ち主を探す。見つかれば、最後に使われた時刻も(1時間に1回まで)更新する */
export async function userForWidgetKey(db: D1Database, key: string, now: Date = new Date()): Promise<User | null> {
  if (!looksLikeWidgetKey(key)) return null;
  const row = await db
    .prepare(
      "SELECT u.id, u.email, u.display_name, k.last_used_at FROM core_widget_keys k JOIN core_users u ON u.id = k.user_id WHERE k.key_hash = ?",
    )
    .bind(await hashWidgetKey(key))
    .first<{ id: number; email: string; display_name: string | null; last_used_at: string | null }>();
  if (!row) return null;
  if (!row.last_used_at || now.getTime() - Date.parse(row.last_used_at) >= LAST_USED_INTERVAL_MS) {
    await db.prepare("UPDATE core_widget_keys SET last_used_at = ? WHERE user_id = ?").bind(now.toISOString(), row.id).run();
  }
  return { id: row.id, email: row.email, displayName: row.display_name };
}

export async function readWidgetOptions(db: D1Database, userId: number): Promise<WidgetOptions> {
  const row = await db
    .prepare("SELECT value FROM core_settings WHERE namespace = ? AND key = ? AND user_id = ?")
    .bind(NAMESPACE_CORE, OPTIONS_KEY, userId)
    .first<{ value: string }>();
  return normalizeWidgetOptions(row ? JSON.parse(row.value) : null);
}

async function characterVersion(db: D1Database): Promise<number | null> {
  const row = await db
    .prepare("SELECT updated_at FROM core_icons WHERE target_id = ? AND size = 180 AND source = 'upload'")
    .bind(CHARACTER_ICON_ID)
    .first<{ updated_at: string }>();
  return row ? Date.parse(row.updated_at) : null;
}

export interface WidgetDeps {
  features: readonly FeatureMeta[];
  servers: readonly RegisteredFeatureServer[];
  registry: readonly SettingsNamespace[];
}

/** ウィジェットに出す値を、各機能から集める(1つの機能が失敗しても、ほかの機能の値は出す) */
export async function buildWidgetResponse(
  env: AppBindings["Bindings"],
  deps: WidgetDeps,
  user: User,
  host: string,
  now: Date,
): Promise<WidgetResponse> {
  const db = env.DB;
  const collected = await Promise.all(
    deps.features.map(async (meta) => {
      const server = deps.servers.find((s) => s.meta.id === meta.id)?.server;
      if (!server?.widget || !meta.widget) return null;
      try {
        const data = await server.widget(
          {
            env,
            db,
            user,
            feature: meta,
            settings: featureSettings(db, deps.registry, meta.id),
            data: sharedData(db, ownedSources(meta)),
          },
          now,
        );
        return data ? { meta, data } : null;
      } catch (error) {
        console.error(`[widget] ${meta.id} の値を作れませんでした`, error);
        return null;
      }
    }),
  );
  const results = collected.filter((x): x is { meta: FeatureMeta; data: FeatureWidgetData } => x !== null);

  const items: WidgetResponse["items"] = [];
  const orders = new Map<string, number>();
  const charts: WidgetResponse["charts"] = [];
  const alerts: WidgetResponse["alerts"] = [];
  const headline: string[] = [];
  let line: { text: string; priority: number } | null = null;
  for (const { meta, data } of results) {
    const path = featurePath(meta.id);
    for (const value of data.items ?? []) {
      const def = meta.widget?.items?.find((d) => d.key === value.key);
      if (!def) {
        console.warn(`[widget] ${meta.id} の項目 "${value.key}" は宣言されていません`);
        continue;
      }
      const id = `${meta.id}.${value.key}`;
      orders.set(id, def.order);
      items.push({ ...value, id, path, lock: def.lockScreen !== false });
    }
    for (const value of data.charts ?? []) {
      const def = meta.widget?.charts?.find((d) => d.key === value.key);
      if (!def) continue;
      charts.push({ ...value, id: `${meta.id}.${value.key}`, label: def.label, path });
    }
    for (const text of data.alerts ?? []) alerts.push({ text, path });
    headline.push(...(data.headline ?? []));
    for (const candidate of data.lines ?? []) {
      if (!line || candidate.priority > line.priority) line = candidate;
    }
  }
  items.sort((a, b) => orders.get(a.id)! - orders.get(b.id)!);

  const [unread, version, options, developer] = await Promise.all([
    unreadNotificationCount(db, user.id),
    characterVersion(db),
    readWidgetOptions(db, user.id),
    readDeveloperState(db, user.id),
  ]);
  return {
    v: 1,
    now: now.toISOString(),
    headline,
    items,
    charts,
    alerts,
    line: line?.text ?? null,
    character: version !== null ? { version } : null,
    unread,
    open: { template: openTemplate(options), host, shortcutName: options.shortcutName },
    elapsed: options.elapsed,
    debug: { forceCharacter: developer.options.widgetForceCharacter === true },
  };
}

function bearer(header: string | undefined): string {
  const m = /^Bearer\s+(\S+)$/i.exec(header?.trim() ?? "");
  return m?.[1] ?? "";
}

/** Access の外に置く口。app.ts で、ログイン確認より前に登録する */
export function registerWidgetPublicRoutes(app: Hono<AppBindings>, deps: WidgetDeps): void {
  app.get("/api/widget/script.js", () => {
    if (!widgetScript.includes(WIDGET_SCRIPT_MARKER)) throw new Error("ウィジェットの本体に目印がありません");
    return new Response(widgetScript, {
      headers: { "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "no-cache" },
    });
  });

  app.get("/api/widget/data", async (c) => {
    c.header("Cache-Control", "no-store");
    const key = bearer(c.req.header("Authorization"));
    if (!key) return c.json({ error: "合言葉がありません", reason: "no_key" }, 401);
    const user = await userForWidgetKey(c.env.DB, key);
    if (!user) return c.json({ error: "合言葉が違います", reason: "bad_key" }, 401);
    const host = new URL(c.req.url).host;
    return c.json<WidgetResponse>(await buildWidgetResponse(c.env, deps, user, host, new Date()));
  });

  app.get("/api/widget/character.png", async (c) => {
    const user = await userForWidgetKey(c.env.DB, bearer(c.req.header("Authorization")));
    if (!user) return c.json({ error: "合言葉が違います", reason: "bad_key" }, 401);
    const row = await c.env.DB.prepare("SELECT png FROM core_icons WHERE target_id = ? AND size = 180 AND source = 'upload'")
      .bind(CHARACTER_ICON_ID)
      .first<{ png: ArrayBuffer | number[] }>();
    if (!row) return c.json({ error: "画像が登録されていません" }, 404);
    const png = row.png instanceof ArrayBuffer ? new Uint8Array(row.png) : Uint8Array.from(row.png);
    return new Response(png, { headers: { "Content-Type": "image/png", "Cache-Control": "no-store" } });
  });

  // この下の口は無い(ログイン確認に回さず、ここで終える)
  app.all("/api/widget/*", (c) => c.json({ error: "見つかりません" }, 404));
}

/** 設定の「ウィジェット」画面の口(ログイン済みのみ) */
export function registerWidgetSettingsRoutes(app: Hono<AppBindings>, features: readonly FeatureMeta[]): void {
  app.get("/api/core/widget", async (c) => {
    const user = c.get("user");
    const row = await c.env.DB.prepare("SELECT created_at, last_used_at FROM core_widget_keys WHERE user_id = ?")
      .bind(user.id)
      .first<{ created_at: string; last_used_at: string | null }>();
    const withWidget = features.filter((f) => f.widget);
    const items = withWidget
      .flatMap((f) => (f.widget?.items ?? []).map((d) => ({ featureName: f.name, label: d.label, order: d.order })))
      .sort((a, b) => a.order - b.order)
      .map(({ featureName, label }) => ({ featureName, label }));
    const charts = withWidget.flatMap((f) => (f.widget?.charts ?? []).map((d) => ({ featureName: f.name, label: d.label })));
    return c.json<WidgetSettingsResponse>({
      key: row ? { createdAt: row.created_at, lastUsedAt: row.last_used_at } : null,
      options: await readWidgetOptions(c.env.DB, user.id),
      items,
      charts,
    });
  });

  // 合言葉を作る(作り直すと、前の合言葉は使えなくなる)。合言葉そのものは、この応答で1回だけ返す
  app.post("/api/core/widget/key", async (c) => {
    const user = c.get("user");
    const key = generateWidgetKey();
    const now = new Date().toISOString();
    await c.env.DB.prepare(
      "INSERT INTO core_widget_keys (user_id, key_hash, created_at, last_used_at) VALUES (?, ?, ?, NULL) " +
        "ON CONFLICT(user_id) DO UPDATE SET key_hash = excluded.key_hash, created_at = excluded.created_at, last_used_at = NULL",
    )
      .bind(user.id, await hashWidgetKey(key), now)
      .run();
    c.header("Cache-Control", "no-store");
    return c.json({ key, createdAt: now });
  });

  app.delete("/api/core/widget/key", async (c) => {
    await c.env.DB.prepare("DELETE FROM core_widget_keys WHERE user_id = ?").bind(c.get("user").id).run();
    return c.json({ ok: true });
  });

  app.put("/api/core/widget/options", async (c) => {
    const user = c.get("user");
    const checked = validateWidgetOptions(await c.req.json().catch(() => null));
    if (!checked.ok) return c.json({ error: checked.error }, 400);
    const now = new Date().toISOString();
    await c.env.DB.prepare(
      "INSERT INTO core_settings (namespace, key, user_id, value, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?) " +
        "ON CONFLICT(namespace, key, user_id) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
    )
      .bind(NAMESPACE_CORE, OPTIONS_KEY, user.id, JSON.stringify(checked.value), now, user.id)
      .run();
    return c.json({ ok: true, options: checked.value });
  });
}
