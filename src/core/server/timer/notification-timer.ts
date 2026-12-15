/**
 * 予約した通知を、指定した時刻に送る Durable Object(2026-12-15。休憩のタイマーの通知の試作)。
 *
 * - 5分おきの定期処理では細かい時刻に送れないため、Durable Objects のアラームを使う。
 * - 1人に1つ(名前は "user:<ユーザーID>")。1つの Durable Object が持てるアラームは1つなので、予約を表に置き、
 *   アラームはいちばん早い予約の時刻に合わせ直す(Cloudflare の公式の説明の形)。
 * - 送るのは、その人の端末すべて。通知を避ける時間帯と通知の一覧(core_notification_log)は通さない。
 *   本人がその場で押して始めるタイマーの終わりを知らせるもので、時間帯で止めると意味が無く、一覧に残す必要も無いため。
 *   オンとオフなど、送ってよいかの判断は、予約する側(scheduled-notify.ts)が予約の時点で行う。
 * - アラームは「少なくとも1回」動き、失敗すると最大6回やり直される(公式)。同じ通知を2回送らないように、
 *   送る前に予約を消している(timer-store.ts)。
 *
 * このファイルは cloudflare:workers を読み込むので、Node のテストでは読み込まない(中身の処理は timer-store.ts でテストする)。
 */
import { DurableObject } from "cloudflare:workers";
import type { Env } from "../env";
import { sendToSubscriptions, subscriptionsForUsers } from "../push/sender";
import {
  deleteTimer,
  ensureTimerTables,
  getTimer,
  listDeliveries,
  nextFireAt,
  putTimer,
  recordReceived,
  recordSent,
  takeDueTimers,
  type DeliveryRow,
  type TimerRequest,
} from "./timer-store";

/** 予定の時刻のこれだけ前に来たアラームでも、送ってよい(アラームが少し早く動いたときに、もう1回待たないため) */
const EARLY_MS = 50;

export class NotificationTimer extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    void ctx.blockConcurrencyWhile(async () => ensureTimerTables(ctx.storage.sql));
  }

  /** 予約する(同じキーなら置き換える) */
  async schedule(request: TimerRequest): Promise<{ key: string; fireAt: number }> {
    putTimer(this.ctx.storage.sql, request);
    await this.syncAlarm();
    return { key: request.key, fireAt: request.fireAt };
  }

  async cancel(key: string): Promise<boolean> {
    const removed = deleteTimer(this.ctx.storage.sql, key);
    if (removed) await this.syncAlarm();
    return removed;
  }

  async pending(key: string): Promise<{ key: string; fireAt: number } | null> {
    return getTimer(this.ctx.storage.sql, key);
  }

  async deliveries(limit: number): Promise<DeliveryRow[]> {
    return listDeliveries(this.ctx.storage.sql, limit);
  }

  async received(id: string, receivedAt: number): Promise<boolean> {
    return recordReceived(this.ctx.storage.sql, id, receivedAt);
  }

  override async alarm(): Promise<void> {
    const sql = this.ctx.storage.sql;
    const due = takeDueTimers(sql, Date.now() + EARLY_MS, () => crypto.randomUUID());
    for (const timer of due) {
      try {
        const devices = await subscriptionsForUsers(this.env.DB, [timer.userId]);
        const sends = await sendToSubscriptions(
          this.env.DB,
          devices,
          { ...timer.payload, receipt: timer.deliveryId, dueAt: timer.fireAt },
          { ttlSeconds: timer.ttlSeconds, urgency: "high" },
        );
        const failed = sends.filter((s) => !s.ok).map((s) => `${s.service} ${s.status ?? ""} ${s.error ?? ""}`.trim());
        recordSent(sql, timer.deliveryId, {
          sentAt: Date.now(),
          sentOk: sends.filter((s) => s.ok).length,
          devices: devices.length,
          detail: devices.length === 0 ? "通知を受け取る端末がありません" : failed.length > 0 ? failed.join(" / ").slice(0, 300) : null,
        });
        console.log(`[timer] ${timer.key} 遅れ ${Date.now() - timer.fireAt}ms 端末 ${devices.length}`);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        recordSent(sql, timer.deliveryId, { sentAt: Date.now(), sentOk: 0, devices: 0, detail: message.slice(0, 300) });
        console.error(`[timer] ${timer.key} の送信に失敗しました`, error);
      }
    }
    await this.syncAlarm();
  }

  /** アラームを、いちばん早い予約の時刻に合わせる(予約が無ければ消す) */
  private async syncAlarm(): Promise<void> {
    const at = nextFireAt(this.ctx.storage.sql);
    if (at === null) {
      await this.ctx.storage.deleteAlarm();
      return;
    }
    if ((await this.ctx.storage.getAlarm()) !== at) await this.ctx.storage.setAlarm(at);
  }
}
