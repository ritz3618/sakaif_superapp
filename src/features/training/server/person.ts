/**
 * 家族の分の記録(2026-12-19。ユーザー決定「家族分も切り替えて記録できるように。デフォルトではそれぞれ自分が表示される」)。
 * 画面は、ほかの家族の記録を開くとき、ヘッダー X-Training-Person にその人のユーザー ID を付けて送る。
 * サーバーは、そのリクエストの間だけ、記録の持ち主(ctx.user)をその人に入れ替える。記録・種目・部位・目標・体重・サカミルへの時間とメッツは、その人のものになる。
 * 入れ替えないもの(Claude の判断): 休憩の通知と休憩の音・タイマーのボタン(使っている本人の設定)、定点写真(本人だけ)。
 */
import type { Context, Next } from "hono";
import { listFamilyUsers, type AppBindings, type FeatureRequestContext, type FamilyUser } from "../../../core/server/feature-api";

export const PERSON_HEADER = "X-Training-Person";

export interface TrainingPerson {
  id: number;
  name: string;
  self: boolean;
}

/** 入れ替えた ctx → 使っている本人の ctx */
const actors = new WeakMap<FeatureRequestContext, FeatureRequestContext>();

/** 使っている本人(ログインしている人)の ctx。入れ替えていなければ ctx そのもの */
export function actorContext(ctx: FeatureRequestContext): FeatureRequestContext {
  return actors.get(ctx) ?? ctx;
}

/** ほかの家族の記録を開いているか */
export function isProxy(ctx: FeatureRequestContext): boolean {
  return actors.has(ctx);
}

/** 呼び名: 表示名、無ければメールアドレスの頭4文字(サカミルの記録する人と同じ決め方) */
export function personName(user: { displayName: string | null; email: string }): string {
  return user.displayName?.trim() || [...user.email.trim()].slice(0, 4).join("") || "名前未設定";
}

export function familyList(users: readonly FamilyUser[], selfId: number): TrainingPerson[] {
  return users.map((u) => ({ id: u.id, name: personName(u), self: u.id === selfId }));
}

/** ヘッダーを見て、記録の持ち主を入れ替える。家族でない ID なら 400 */
export async function switchPerson(c: Context<AppBindings>, next: Next): Promise<Response | void> {
  const raw = c.req.header(PERSON_HEADER);
  if (!raw) return next();
  const ctx = c.get("featureContext") as FeatureRequestContext;
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: "記録する人が違います" }, 400);
  if (id === ctx.user.id) return next();
  const target = (await listFamilyUsers(ctx.db)).find((u) => u.id === id);
  if (!target) return c.json({ error: "記録する人が違います" }, 400);
  const proxied: FeatureRequestContext = { ...ctx, user: { ...ctx.user, id: target.id, email: target.email, displayName: target.displayName } };
  actors.set(proxied, ctx);
  c.set("featureContext", proxied);
  return next();
}
