/**
 * 予約した通知(Durable Object の NotificationTimer)を使うための入口。
 * 人ごとに1つの Durable Object を使う(名前は "user:<ユーザーID>")。
 */
import type { Env } from "../env";
import type { TimerPayload } from "./timer-store";

/** Durable Object の設定(wrangler.jsonc の durable_objects)があるか */
export function timersAvailable(env: Env): boolean {
  return env.TIMERS !== undefined;
}

export function timerFor(env: Env, userId: number) {
  if (!env.TIMERS) throw new Error("予約した通知の Durable Object(TIMERS)が設定されていません");
  return env.TIMERS.getByName(`user:${userId}`);
}

export interface ScheduleNotificationInput {
  userId: number;
  /** 同じ人の中で一意なキー。同じキーで予約し直すと、前の予約を置き換える */
  key: string;
  /** 今から何秒後に送るか */
  delaySeconds: number;
  /** 送る中身。文面のパターンごとに1つ(予約の時点で、直前と違うものを1つ選ぶ) */
  payloads: readonly TimerPayload[];
  /** 届けられないまま、この秒数を過ぎたら捨ててよい(既定 120 秒。遅れて届いたタイマーの通知は役に立たないため) */
  ttlSeconds?: number;
  now?: number;
}

/** 予約できる秒数の上限(1時間)。休憩のタイマーには十分で、押し間違いで遠い先に予約しないため */
export const MAX_DELAY_SECONDS = 60 * 60;

export async function scheduleNotification(env: Env, input: ScheduleNotificationInput): Promise<{ key: string; fireAt: number }> {
  if (!Number.isFinite(input.delaySeconds) || input.delaySeconds < 1 || input.delaySeconds > MAX_DELAY_SECONDS) {
    throw new Error(`秒数は 1〜${MAX_DELAY_SECONDS} にしてください`);
  }
  const fireAt = (input.now ?? Date.now()) + Math.round(input.delaySeconds * 1000);
  return timerFor(env, input.userId).schedule({
    key: input.key,
    userId: input.userId,
    fireAt,
    payloads: input.payloads,
    ttlSeconds: input.ttlSeconds ?? 120,
  });
}

export async function cancelScheduledNotification(env: Env, userId: number, key: string): Promise<boolean> {
  return timerFor(env, userId).cancel(key);
}
