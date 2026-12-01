/** 設定のAPI(/api/core/settings)。 */
import type { Hono } from "hono";
import type { FeatureMeta } from "../../shared/feature";
import { validateSettingValue, type SettingSection } from "../../shared/settings";
import type { AppBindings } from "../env";
import { findSettingDef, settingSectionsForUser, writeSetting, type SettingsNamespace } from "../settings";

export function registerSettingsRoutes(
  app: Hono<AppBindings>,
  features: readonly FeatureMeta[],
  registry: readonly SettingsNamespace[],
): void {
  app.get("/api/core/settings", async (c) => {
    const user = c.get("user");
    return c.json<SettingSection[]>(await settingSectionsForUser(c.env.DB, registry, user.id));
  });

  app.put("/api/core/settings", async (c) => {
    const user = c.get("user");
    const body = await c.req.json<{ namespace?: string; key?: string; value?: unknown }>();
    const def = findSettingDef(registry, body.namespace ?? "", body.key ?? "");
    if (!def) return c.json({ error: "その設定はありません" }, 404);
    const checked = validateSettingValue(def, body.value === undefined ? null : body.value);
    if (!checked.ok) return c.json({ error: checked.error }, 400);
    const updatedAt = await writeSetting(c.env.DB, body.namespace!, def, user.id, checked.value);
    return c.json({ ok: true, updatedAt });
  });
}
