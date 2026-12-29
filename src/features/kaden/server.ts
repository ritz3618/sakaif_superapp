/** さぶリモのサーバー側。GET /list: 2社の家電の一覧(画面のボタンを押したときだけ呼ぶ)。 */
import { defineFeatureServer, featureContext } from "../../core/server/feature-api";
import { readKadenList } from "./server/list";

export default defineFeatureServer({
  routes(app) {
    app.get("/list", async (c) => {
      const ctx = featureContext(c);
      return c.json(await readKadenList(ctx.db, ctx.settings, new Date()), 200, { "Cache-Control": "no-store" });
    });
  },
});
