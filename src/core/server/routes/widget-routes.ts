/**
 * iPhone のウィジェット(Scriptable。引き継ぎメモ 12 節)。
 *
 * Cloudflare Access の外(ログイン画面を通らない)に置く口: /api/widget/*
 * - GET /api/widget/script.js      Scriptable の本体。中身はリポジトリと同じで秘密を含まないので、合言葉なしで返す(2026-12-01 ユーザー決定)
 * - GET /api/widget/data           ウィジェットに出す値(合言葉が必要。読み取りだけ、値は最小限)
 * - GET /api/widget/character.png  キャラクターの画像(合言葉が必要)
 * - GET /api/widget/link-icon/:id  外部のアプリを開くボタンのアイコン(合言葉が必要)
 * - POST /api/widget/navigate      押したときに開く画面を預かる(合言葉が必要)
 * - GET /api/widget/image/:id      ウィジェット用の画像(合言葉が必要)
 * Access の設定では、これらだけを対象から外す(パス api/widget/* に Bypass。手順は docs/cloudflare-setup.md)。
 * ほかの API は、今までどおり Access のログインが必要(このファイルの登録は、ログイン確認より前に置く)。
 *
 * ログイン済みの人だけが使う口(設定の「ウィジェット」画面): /api/core/widget
 * - 合言葉を作る・作り直す(作った直後に1回だけ返す)・無効にする、押したときの開き方などの人ごとの設定。
 */
import type { Hono } from "hono";
import { CHARACTER_ICON_ID } from "../../shared/app";
import { featurePath, headerLinkIconId, type FeatureMeta } from "../../shared/feature";
import { NAMESPACE_CORE } from "../../shared/settings";
import {
  generateWidgetKey,
  looksLikeWidgetKey,
  normalizeWidgetButtons,
  normalizeWidgetOptions,
  openTemplate,
  validateWidgetButtons,
  validateWidgetOptions,
  WIDGET_IMAGE_MAX,
  WIDGET_IMAGE_MAX_BYTES,
  WIDGET_IMAGE_MAX_SIDE,
  WIDGET_SCRIPT_MARKER,
  type FeatureWidgetData,
  type WidgetButton,
  type WidgetImageInfo,
  type WidgetLink,
  type WidgetOverlay,
  type WidgetOptions,
  type WidgetResponse,
  type WidgetSettingsResponse,
} from "../../shared/widget";
import type { RegisteredFeatureServer } from "../app";
import { ownedSources, sharedData } from "../data";
import type { AppBindings, User } from "../env";
import { featureSettings, type SettingsNamespace } from "../settings";
import { unreadNotificationCount } from "./notification-routes";
import { base64UrlToBytes } from "../encoding";
import { parsePngSize } from "../png";
import { readDeveloperState } from "./developer-routes";
import { kvGet, kvSet } from "../kv";
import widgetScript from "../widget/scriptable-widget.js?raw";

const OPTIONS_KEY = "widgetOptions";
const BUTTONS_KEY = "widgetButtons";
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

/** 人ごとの共通の設定(ウィジェットの設定)を読む。無ければ null */
async function readUserSetting(db: D1Database, key: string, userId: number): Promise<unknown> {
  const row = await db
    .prepare("SELECT value FROM core_settings WHERE namespace = ? AND key = ? AND user_id = ?")
    .bind(NAMESPACE_CORE, key, userId)
    .first<{ value: string }>();
  return row ? JSON.parse(row.value) : null;
}

async function writeUserSetting(db: D1Database, key: string, userId: number, value: unknown): Promise<void> {
  const now = new Date().toISOString();
  await db
    .prepare(
      "INSERT INTO core_settings (namespace, key, user_id, value, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?) " +
        "ON CONFLICT(namespace, key, user_id) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
    )
    .bind(NAMESPACE_CORE, key, userId, JSON.stringify(value), now, userId)
    .run();
}

export async function readWidgetOptions(db: D1Database, userId: number): Promise<WidgetOptions> {
  return normalizeWidgetOptions(await readUserSetting(db, OPTIONS_KEY, userId));
}

export async function readWidgetButtons(db: D1Database, userId: number): Promise<WidgetButton[]> {
  return normalizeWidgetButtons(await readUserSetting(db, BUTTONS_KEY, userId));
}

/** 登録(アップロード)した 180px の画像の版(登録日時)。無ければ null */
async function uploadedIconVersion(db: D1Database, targetId: string): Promise<number | null> {
  const row = await db
    .prepare("SELECT updated_at FROM core_icons WHERE target_id = ? AND size = 180 AND source = 'upload'")
    .bind(targetId)
    .first<{ updated_at: string }>();
  return row ? Date.parse(row.updated_at) : null;
}

/** 登録した 180px の画像(PNG)を返す。無ければ 404 */
async function uploadedIconResponse(db: D1Database, targetId: string): Promise<Response> {
  const row = await db
    .prepare("SELECT png FROM core_icons WHERE target_id = ? AND size = 180 AND source = 'upload'")
    .bind(targetId)
    .first<{ png: ArrayBuffer | number[] }>();
  if (!row) return Response.json({ error: "画像が登録されていません" }, { status: 404 });
  const png = row.png instanceof ArrayBuffer ? new Uint8Array(row.png) : Uint8Array.from(row.png);
  return new Response(png, { headers: { "Content-Type": "image/png", "Cache-Control": "no-store" } });
}

/** 外部のアプリを開くボタン(機能の headerLink)。アイコンは、設定で登録した画像を優先する */
async function widgetLinks(db: D1Database, features: readonly FeatureMeta[]): Promise<WidgetLink[]> {
  return Promise.all(
    features
      .filter((f) => f.headerLink)
      .map(async (f) => {
        const version = await uploadedIconVersion(db, headerLinkIconId(f.id));
        const icon = version !== null ? { version } : f.headerLink!.icon ? { url: f.headerLink!.icon } : null;
        return { id: f.id, label: f.headerLink!.label, url: f.headerLink!.url, icon };
      }),
  );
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
  const forecasts: WidgetResponse["forecasts"] = [];
  const panels: NonNullable<WidgetResponse["panels"]> = [];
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
    for (const f of data.forecasts ?? []) forecasts.push({ ...f, id: `${meta.id}.${f.key}`, path: `${path}${f.subPath ?? ""}` });
    for (const value of data.panels ?? []) {
      const def = meta.widget?.panels?.find((d) => d.key === value.key);
      if (!def) continue;
      panels.push({
        ...value,
        id: `${meta.id}.${value.key}`,
        label: def.label,
        path: `${path}${value.subPath ?? ""}`,
        gauges: value.gauges.slice(0, 10).map((g) => ({ ...g, path: `${path}${g.subPath ?? value.subPath ?? ""}` })),
        buttons: (value.buttons ?? []).slice(0, 6).map((b) => ({ ...b, path: `${path}${b.subPath}` })),
      });
    }
    for (const text of data.alerts ?? []) alerts.push({ text, path });
    headline.push(...(data.headline ?? []));
    for (const candidate of data.lines ?? []) {
      if (!line || candidate.priority > line.priority) line = candidate;
    }
  }
  items.sort((a, b) => orders.get(a.id)! - orders.get(b.id)!);

  const [unread, version, options, developer, images, links, buttons] = await Promise.all([
    unreadNotificationCount(db, user.id),
    uploadedIconVersion(db, CHARACTER_ICON_ID),
    readWidgetOptions(db, user.id),
    readDeveloperState(db, user.id),
    db.prepare("SELECT id FROM core_widget_images ORDER BY id").all<{ id: number }>(),
    widgetLinks(db, deps.features),
    readWidgetButtons(db, user.id),
  ]);
  return {
    v: 1,
    now: now.toISOString(),
    headline,
    items,
    charts,
    forecasts,
    panels,
    alerts,
    line: line?.text ?? null,
    character: version !== null ? { version } : null,
    unread,
    open: { template: openTemplate(options), host, shortcutName: options.shortcutName },
    images: images.results.map((r) => ({ id: r.id })),
    idleCharacter: options.idleCharacter,
    overlay: developer.options.widgetCharacterOverlay as WidgetOverlay,
    links,
    buttons,
  };
}

async function widgetImageResponse(db: D1Database, id: number): Promise<Response> {
  const row = Number.isInteger(id)
    ? await db.prepare("SELECT data, mime FROM core_widget_images WHERE id = ?").bind(id).first<{ data: ArrayBuffer | number[]; mime: string }>()
    : null;
  if (!row) return Response.json({ error: "画像が見つかりません" }, { status: 404 });
  const bytes = row.data instanceof ArrayBuffer ? new Uint8Array(row.data) : Uint8Array.from(row.data);
  return new Response(bytes, { headers: { "Content-Type": row.mime, "Cache-Control": "private, max-age=31536000, immutable" } });
}

/** JPEG の幅と高さ(SOF の印を探す)。読めなければ null */
export function parseJpegSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) return null;
    const marker = bytes[i + 1]!;
    const length = (bytes[i + 2]! << 8) | bytes[i + 3]!;
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: (bytes[i + 5]! << 8) | bytes[i + 6]!, width: (bytes[i + 7]! << 8) | bytes[i + 8]! };
    }
    i += 2 + length;
  }
  return null;
}

/** 預かった「次に開く画面」を使える時間(押してから SABU6 が開くまで) */
export const WIDGET_NAV_TTL_MS = 60 * 1000;

const navKey = (userId: number) => `widget-nav:${userId}`;

/**
 * 開く画面のパス(「/」か「/英小文字…/」の形だけ。外のサイトへは移らない)。
 * 後ろに「?slot=breakfast&person=1」のような検索の部分を付けてもよい(英数字と = & _ - . だけ。2026-12-13 食事のパネルのボタン)
 */
export function isWidgetNavPath(path: string): boolean {
  return path === "/" || (/^\/[a-z0-9][a-z0-9/_-]*\/(\?[A-Za-z0-9=&_.-]*)?$/.test(path) && path.length <= 160 && !path.includes("//"));
}

/** 預かった画面を受け取る(1回だけ。古いものは捨てる) */
export async function takeWidgetNav(db: D1Database, userId: number, now: number = Date.now()): Promise<string | null> {
  const raw = await kvGet(db, navKey(userId));
  if (!raw) return null;
  await kvSet(db, navKey(userId), "");
  try {
    const { path, at } = JSON.parse(raw) as { path: string; at: number };
    return now - at <= WIDGET_NAV_TTL_MS && isWidgetNavPath(path) ? path : null;
  } catch {
    return null;
  }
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
    return uploadedIconResponse(c.env.DB, CHARACTER_ICON_ID);
  });

  // 外部のアプリを開くボタンのアイコン(設定の「アイコン」で登録した画像。合言葉が必要)
  app.get("/api/widget/link-icon/:id", async (c) => {
    const user = await userForWidgetKey(c.env.DB, bearer(c.req.header("Authorization")));
    if (!user) return c.json({ error: "合言葉が違います", reason: "bad_key" }, 401);
    const feature = deps.features.find((f) => f.id === c.req.param("id") && f.headerLink);
    if (!feature) return c.json({ error: "見つかりません" }, 404);
    return uploadedIconResponse(c.env.DB, headerLinkIconId(feature.id));
  });

  // ウィジェットを押したときに開く画面を預かる(合言葉が必要。2026-12-03 ユーザー決定)。
  // iPhone は webapp:// の後ろのパスを使わず、どこを押しても同じ画面が開くため、Scriptable がここに「次に開く画面」を伝えてから
  // SABU6 を開き、SABU6 は前に出たときに /api/core/widget/navigate で受け取って、その画面へ移る
  app.post("/api/widget/navigate", async (c) => {
    const user = await userForWidgetKey(c.env.DB, bearer(c.req.header("Authorization")));
    if (!user) return c.json({ error: "合言葉が違います", reason: "bad_key" }, 401);
    const body = (await c.req.json().catch(() => null)) as { path?: unknown } | null;
    const path = typeof body?.path === "string" ? body.path : "";
    if (!isWidgetNavPath(path)) return c.json({ error: "開く画面の形が正しくありません" }, 400);
    await kvSet(c.env.DB, navKey(user.id), JSON.stringify({ path, at: Date.now() }));
    return c.json({ ok: true });
  });

  // ウィジェット用のさぶろーの画像(合言葉が必要。画像は変わらないので、iPhone 側は ID ごとに保存して使い回す)
  app.get("/api/widget/image/:id", async (c) => {
    const user = await userForWidgetKey(c.env.DB, bearer(c.req.header("Authorization")));
    if (!user) return c.json({ error: "合言葉が違います", reason: "bad_key" }, 401);
    return widgetImageResponse(c.env.DB, Number(c.req.param("id")));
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
    const panels = withWidget.flatMap((f) => (f.widget?.panels ?? []).map((d) => ({ featureName: f.name, label: d.label })));
    return c.json<WidgetSettingsResponse>({
      key: row ? { createdAt: row.created_at, lastUsedAt: row.last_used_at } : null,
      options: await readWidgetOptions(c.env.DB, user.id),
      items,
      charts,
      panels,
      buttons: await readWidgetButtons(c.env.DB, user.id),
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

  // ---- ウィジェット用のさぶろーの画像(夫婦共通、最大10枚。開発者向け設定の画面から登録する) ----
  app.get("/api/core/widget/images", async (c) => {
    const rows = await c.env.DB.prepare("SELECT id, width, height, created_at FROM core_widget_images ORDER BY id").all<{
      id: number;
      width: number;
      height: number;
      created_at: string;
    }>();
    return c.json<WidgetImageInfo[]>(rows.results.map((r) => ({ id: r.id, width: r.width, height: r.height, createdAt: r.created_at })));
  });

  app.get("/api/core/widget/images/:id", (c) => widgetImageResponse(c.env.DB, Number(c.req.param("id"))));

  app.post("/api/core/widget/images", async (c) => {
    const user = c.get("user");
    const body = (await c.req.json().catch(() => null)) as { data?: unknown } | null;
    if (typeof body?.data !== "string") return c.json({ error: "画像がありません" }, 400);
    let bytes: Uint8Array;
    try {
      bytes = base64UrlToBytes(body.data);
    } catch {
      return c.json({ error: "画像の形式が正しくありません" }, 400);
    }
    if (bytes.length > WIDGET_IMAGE_MAX_BYTES) return c.json({ error: "画像が大きすぎます" }, 400);
    const jpeg = parseJpegSize(bytes);
    const png = jpeg ? null : parsePngSize(bytes);
    const size = jpeg ?? png;
    if (!size) return c.json({ error: "JPEG か PNG の画像にしてください" }, 400);
    if (size.width > WIDGET_IMAGE_MAX_SIDE || size.height > WIDGET_IMAGE_MAX_SIDE) return c.json({ error: "画像が大きすぎます" }, 400);
    const count = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM core_widget_images").first<{ n: number }>();
    if ((count?.n ?? 0) >= WIDGET_IMAGE_MAX) return c.json({ error: `画像は${WIDGET_IMAGE_MAX}枚までです。どれかを消してから足してください` }, 400);
    await c.env.DB.prepare("INSERT INTO core_widget_images (data, mime, width, height, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(bytes, jpeg ? "image/jpeg" : "image/png", size.width, size.height, new Date().toISOString(), user.id)
      .run();
    return c.json({ ok: true });
  });

  app.delete("/api/core/widget/images/:id", async (c) => {
    await c.env.DB.prepare("DELETE FROM core_widget_images WHERE id = ?").bind(Number(c.req.param("id"))).run();
    return c.json({ ok: true });
  });

  // ウィジェットから預かった「次に開く画面」を受け取る(SABU6 が前に出たときに呼ぶ)
  app.get("/api/core/widget/navigate", async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json({ path: await takeWidgetNav(c.env.DB, c.get("user").id) });
  });

  app.put("/api/core/widget/options", async (c) => {
    const user = c.get("user");
    const checked = validateWidgetOptions(await c.req.json().catch(() => null));
    if (!checked.ok) return c.json({ error: checked.error }, 400);
    await writeUserSetting(c.env.DB, OPTIONS_KEY, user.id, checked.value);
    return c.json({ ok: true, options: checked.value });
  });

  // ボタンのウィジェットのボタン(人ごと。並び順のまま保存する)
  app.put("/api/core/widget/buttons", async (c) => {
    const user = c.get("user");
    const checked = validateWidgetButtons(await c.req.json().catch(() => null));
    if (!checked.ok) return c.json({ error: checked.error }, 400);
    await writeUserSetting(c.env.DB, BUTTONS_KEY, user.id, checked.value);
    return c.json({ ok: true, buttons: checked.value });
  });
}
