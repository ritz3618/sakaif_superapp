/**
 * 機能が「予約した通知」を使う入口(feature-api から書き出す)。
 * - キーは機能ごとに分ける("<機能ID>:<キー>")。同じキーで予約し直すと、前の予約を置き換える。
 * - 本人が、その機能の「通知を受け取る」をオフにしていれば予約しない(null を返す)。
 * - 文面は、機能の messages の型に values を差し込んで、全部のパターンを作って渡す。
 *   どのパターンにするかは、Durable Object が予約の時点で、同じキーの直前と違うものを選ぶ。
 * - 通知を避ける時間帯と通知の一覧は通さない(notification-timer.ts)。
 */
import { missingValues, MissingMessageValueError, renderMessage, type MessageSet, type MessageValues } from "../../shared/messages";
import { FEATURE_NOTIFY_KEY } from "../../shared/settings";
import type { FeatureRequestContext } from "../feature-api";
import { cancelScheduledNotification, scheduleNotification, timersAvailable } from "./scheduled-notify";

export interface FeatureTimerRequest {
  /** 機能の中で一意なキー(例: "rest") */
  key: string;
  /** 今から何秒後に送るか(1〜3600) */
  delaySeconds: number;
  /** 通知の種類(feature.ts の notifications と、messages のキー) */
  type: string;
  /** 文面の型に差し込む値 */
  values: MessageValues;
  /** 通知をタップしたときに開くパス */
  url?: string;
  /** 同じ tag の通知は、端末の上で新しいものに置き換わる */
  tag?: string;
  /** 届けられないまま、この秒数を過ぎたら捨ててよい(既定 120 秒) */
  ttlSeconds?: number;
}

const fullKey = (ctx: FeatureRequestContext, key: string) => `${ctx.feature.id}:${key}`;

/** ログイン中の人に、指定した秒数のあとに通知を送る予約をする。予約しなかったら null */
export async function scheduleFeatureTimer(
  ctx: FeatureRequestContext,
  messages: MessageSet,
  request: FeatureTimerRequest,
): Promise<{ fireAt: number } | null> {
  const template = messages[request.type];
  if (!template) throw new Error(`通知の種類 "${ctx.feature.id}/${request.type}" の文面の型がありません`);
  const missing = missingValues(template, request.values);
  if (missing.length > 0) throw new MissingMessageValueError(missing);
  if (!timersAvailable(ctx.env)) return null;
  if ((await ctx.settings.get(FEATURE_NOTIFY_KEY, ctx.user.id)) === false) return null;
  const payloads = template.bodies.map((_, i) => ({
    ...renderMessage(template, i, request.values),
    url: request.url,
    tag: request.tag,
  }));
  const result = await scheduleNotification(ctx.env, {
    userId: ctx.user.id,
    key: fullKey(ctx, request.key),
    delaySeconds: request.delaySeconds,
    payloads,
    ttlSeconds: request.ttlSeconds,
  });
  return { fireAt: result.fireAt };
}

/** 予約を取り消す。取り消せたら true(予約が無ければ false) */
export async function cancelFeatureTimer(ctx: FeatureRequestContext, key: string): Promise<boolean> {
  if (!timersAvailable(ctx.env)) return false;
  return cancelScheduledNotification(ctx.env, ctx.user.id, fullKey(ctx, key));
}
