/**
 * 予約した通知(Durable Object の中の SQLite)の処理を、Node の SQLite で確かめる。
 * Durable Object 本体(cloudflare:workers を読み込む)は Node では動かないので、保存と取り出しの処理だけを試す。
 */
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import {
  DELIVERY_KEEP,
  deleteTimer,
  ensureTimerTables,
  getTimer,
  listDeliveries,
  nextFireAt,
  putTimer,
  recordReceived,
  recordSent,
  takeDueTimers,
  type TimerSql,
} from "../src/core/server/timer/timer-store";

function sql(): TimerSql {
  const db = new DatabaseSync(":memory:");
  const store: TimerSql = {
    exec: (query: string, ...bindings: unknown[]) => ({
      toArray: () => db.prepare(query).all(...(bindings as (string | number | null)[])) as never[],
    }),
  };
  ensureTimerTables(store);
  return store;
}

const payload = { title: "休憩おわり", body: "次のセット", tag: "t" };
let counter = 0;
const newId = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`;

describe("予約した通知", () => {
  it("同じキーで予約し直すと置き換わり、アラームはいちばん早い予約に合わせる", () => {
    const s = sql();
    putTimer(s, { key: "rest", userId: 1, fireAt: 5000, payload, ttlSeconds: 120 });
    putTimer(s, { key: "other", userId: 1, fireAt: 9000, payload, ttlSeconds: 120 });
    expect(nextFireAt(s)).toBe(5000);
    putTimer(s, { key: "rest", userId: 1, fireAt: 12000, payload, ttlSeconds: 120 });
    expect(getTimer(s, "rest")).toEqual({ key: "rest", fireAt: 12000 });
    expect(nextFireAt(s)).toBe(9000);
    expect(deleteTimer(s, "other")).toBe(true);
    expect(deleteTimer(s, "other")).toBe(false);
    expect(nextFireAt(s)).toBe(12000);
    expect(deleteTimer(s, "rest")).toBe(true);
    expect(nextFireAt(s)).toBeNull();
  });

  it("時刻が来た予約だけを取り出して消し、送った結果の行を作る(やり直しても2回送らない)", () => {
    const s = sql();
    putTimer(s, { key: "a", userId: 1, fireAt: 2000, payload, ttlSeconds: 60 });
    putTimer(s, { key: "b", userId: 2, fireAt: 1000, payload, ttlSeconds: 60 });
    putTimer(s, { key: "c", userId: 1, fireAt: 8000, payload, ttlSeconds: 60 });
    const due = takeDueTimers(s, 2000, newId);
    expect(due.map((d) => [d.key, d.userId, d.fireAt])).toEqual([
      ["b", 2, 1000],
      ["a", 1, 2000],
    ]);
    expect(due[0]!.payload).toEqual(payload);
    expect(takeDueTimers(s, 2000, newId)).toEqual([]);
    expect(nextFireAt(s)).toBe(8000);
    expect(listDeliveries(s, 10).map((d) => [d.key, d.sentAt])).toEqual([
      ["a", null],
      ["b", null],
    ]);
  });

  it("送った結果と受け取った時刻を残す(受け取りは最初の1台の時刻)", () => {
    const s = sql();
    putTimer(s, { key: "a", userId: 1, fireAt: 1000, payload, ttlSeconds: 60 });
    const [due] = takeDueTimers(s, 1000, newId);
    recordSent(s, due!.deliveryId, { sentAt: 1100, sentOk: 1, devices: 2, detail: "web.push.apple.com 410" });
    expect(recordReceived(s, due!.deliveryId, 1900)).toBe(true);
    expect(recordReceived(s, due!.deliveryId, 2500)).toBe(true);
    expect(recordReceived(s, "00000000-0000-4000-8000-ffffffffffff", 2500)).toBe(false);
    expect(listDeliveries(s, 10)).toEqual([
      { id: due!.deliveryId, key: "a", dueAt: 1000, sentAt: 1100, sentOk: 1, devices: 2, detail: "web.push.apple.com 410", receivedAt: 1900 },
    ]);
  });

  it(`送った結果は新しいものから ${DELIVERY_KEEP} 件だけ残す`, () => {
    const s = sql();
    for (let i = 1; i <= DELIVERY_KEEP + 5; i++) {
      putTimer(s, { key: "rest", userId: 1, fireAt: i * 1000, payload, ttlSeconds: 60 });
      const [due] = takeDueTimers(s, i * 1000, newId);
      recordSent(s, due!.deliveryId, { sentAt: i * 1000 + 10, sentOk: 1, devices: 1, detail: null });
    }
    const rows = listDeliveries(s, 100);
    expect(rows).toHaveLength(DELIVERY_KEEP);
    expect(rows[0]!.dueAt).toBe((DELIVERY_KEEP + 5) * 1000);
    expect(rows.at(-1)!.dueAt).toBe(6000);
  });
});
