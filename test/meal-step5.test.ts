/**
 * 食事記録の 13-15(家族の分をまとめて記録)・手順5(体重)・手順6(プロモード・脂質の下限・Claude のコネクタ)のテスト。
 * 架空のデータを使い、外部には接続しない。
 */
import { describe, expect, it } from "vitest";
import { createCore } from "../src/core/server";
import type { Env } from "../src/core/server/env";
import { features } from "../src/features/registry";
import { featureMigrations } from "../src/features/registry.migrations";
import { featureServers } from "../src/features/registry.server";
import { applyTemplate, fatPercentOf, goalTemplate, isFatBelowMin } from "../src/features/meal/shared/goal";
import { parseWeightSamples, toJstMinute, toKg } from "../src/features/meal/shared/weight";
import { bearerKey, generateAccessKey } from "../src/features/meal/server/keys";
import type { DayState, EntryDetail, Goal, HistoryItem, Person, RecordResult, TrendDay, WeightRecord } from "../src/features/meal/shared/types";
import { createFakeD1 } from "./helpers/fake-d1";
import { portionsOf, startChoice } from "../src/features/meal/web/people-choice";
import { coreMigrations } from "../src/core/server/db/core-migrations";
import { applyMigrations } from "../src/core/server/db/migrate";

describe("体重の読み取り", () => {
  it("時差つきの日時を日本時間に直す。時差が無ければ日本時間とみなす。ありえない日付は読まない", () => {
    expect(toJstMinute("2026-12-05T07:12:00+09:00")).toBe("2026-12-05T07:12");
    expect(toJstMinute("2026-12-04T22:12:00Z")).toBe("2026-12-05T07:12");
    expect(toJstMinute("2026-12-04T23:30:00-0500")).toBe("2026-12-05T13:30");
    expect(toJstMinute("2026/12/5 7:05")).toBe("2026-12-05T07:05");
    // 12時間表示(日本語の iPhone は「午前0:30」「午後0:15」のように 0〜11 時で出す。英語は 12 時)
    expect(toJstMinute("2026/12/05 午前7:12")).toBe("2026-12-05T07:12");
    expect(toJstMinute("2026/12/05 午後7:12")).toBe("2026-12-05T19:12");
    expect(toJstMinute("2026/12/05 午前0:30")).toBe("2026-12-05T00:30");
    expect(toJstMinute("2026/12/05 午後0:15")).toBe("2026-12-05T12:15");
    expect(toJstMinute("2026/12/05 12:15 AM")).toBe("2026-12-05T00:15");
    expect(toJstMinute("2026/12/05 7:12 PM")).toBe("2026-12-05T19:12");
    expect(toJstMinute("2026/12/05 午後13:00")).toBeNull();
    expect(parseWeightSamples("2026/12/05 午後7:12 72.6\n2026/12/06 7:10 PM 72.4 kg").samples.map((s) => [s.measuredAt, s.kg])).toEqual([
      ["2026-12-05T19:12", 72.6],
      ["2026-12-06T19:10", 72.4],
    ]);
    expect(toJstMinute("2026年12月5日 7:05")).toBe("2026-12-05T07:05");
    expect(toJstMinute("2026-02-30 07:00")).toBeNull();
    expect(toJstMinute("きのう")).toBeNull();
  });

  it("kg の値(lb は kg に直す。範囲の外は読まない)", () => {
    expect(toKg(72.6)).toBe(72.6);
    expect(toKg("72.6 kg")).toBe(72.6);
    expect(toKg("72,6")).toBe(72.6);
    expect(toKg("160 lb")).toBe(72.57);
    expect(toKg(5)).toBeNull();
    expect(toKg("abc")).toBeNull();
  });

  it("1行に1件のテキストと JSON の両方を読む。読めない行は数えて飛ばし、同じ時刻は1件にまとめる", () => {
    const text = parseWeightSamples(
      "2026-12-05T07:12:00+09:00 72.6 kg\n2026-12-05T21:40:00+09:00\t73.1\n\nこれは体重ではない\n2026-12-04T07:00:00+09:00, 72.9\n2026-12-05T07:12:00+09:00 72.5",
    );
    expect(text.skipped).toBe(1);
    expect(text.samples).toEqual([
      { measuredAt: "2026-12-04T07:00", date: "2026-12-04", kg: 72.9 },
      { measuredAt: "2026-12-05T07:12", date: "2026-12-05", kg: 72.5 },
      { measuredAt: "2026-12-05T21:40", date: "2026-12-05", kg: 73.1 },
    ]);
    const json = parseWeightSamples({ samples: [{ at: "2026-12-05T07:12:00+09:00", kg: 72.6 }, { at: "x", kg: 1 }] });
    expect(json.samples).toHaveLength(1);
    expect(json.skipped).toBe(1);
    expect(parseWeightSamples({ text: "2026/12/05 7:12 72.6 kg" }).samples).toEqual([{ measuredAt: "2026-12-05T07:12", date: "2026-12-05", kg: 72.6 }]);
  });
});

describe("プロモードのテンプレートと脂質の下限", () => {
  it("減量: P 体重×2.0、F 20%、C 残り。カロリーが足りなければ C は 0 で、足りない分を返す", () => {
    expect(applyTemplate(goalTemplate("cut"), 2000, 70)).toEqual({ protein: 140, fat: 44.4, carbs: 260.1, shortKcal: 0 });
    expect(applyTemplate(goalTemplate("maintain"), 2400, 60)).toEqual({ protein: 90, fat: 66.7, carbs: 359.9, shortKcal: 0 });
    expect(applyTemplate(goalTemplate("cut"), 800, 100).carbs).toBe(0);
    expect(applyTemplate(goalTemplate("cut"), 800, 100).shortKcal).toBeGreaterThan(0);
  });

  it("脂質がカロリーの 20% を下回ると注意(ちょうど 20% は注意しない)", () => {
    expect(fatPercentOf(50, 2000)).toBeCloseTo(22.5);
    expect(isFatBelowMin(40, 2000)).toBe(true);
    expect(isFatBelowMin(44.4, 2000)).toBe(false);
    expect(isFatBelowMin(0, 0)).toBe(false);
  });
});

describe("合言葉の形", () => {
  it("Bearer の値は、SABU6 が作った形のときだけ受け取る", () => {
    const key = generateAccessKey();
    expect(key).toMatch(/^sabu6_[A-Za-z0-9_-]{43}$/);
    expect(bearerKey(`Bearer ${key}`)).toBe(key);
    expect(bearerKey(`bearer ${key} `)).toBe(key);
    expect(bearerKey(key)).toBeNull();
    expect(bearerKey("Bearer short")).toBeNull();
    expect(bearerKey(undefined)).toBeNull();
  });
});

// ---- API(共通部分ごと動かす) ----

let setupCount = 0;

async function setup() {
  // 共通部分は、ログインした人をメールアドレスで覚えておく(テストごとに別の人にする)
  setupCount += 1;
  const A = `parent-a-${setupCount}@example.invalid`;
  const B = `parent-b-${setupCount}@example.invalid`;
  const db = createFakeD1();
  await applyMigrations(db, [...coreMigrations, ...featureMigrations]);
  const core = createCore({ features, servers: featureServers, featureMigrations });
  const assets = { fetch: async () => new Response("") } as unknown as Fetcher;
  const devEnv = (email: string) => ({ DB: db, ASSETS: assets, AUTH_MODE: "dev", DEV_USER_EMAIL: email }) as Env;
  // Access の外の口は、本番と同じく Access のログイン確認がある設定で呼ぶ(ログインなしで届くことを確かめる)
  const accessEnv = { DB: db, ASSETS: assets, AUTH_MODE: "access" } as Env;
  const call = (env: Env, path: string, init?: RequestInit) =>
    core.fetch!(
      new Request(`${env.AUTH_MODE === "dev" ? "http://localhost" : "https://sabu6.example.invalid"}${path}`, init) as never,
      env,
      {} as ExecutionContext,
    ) as Promise<Response>;
  const api = async <T>(email: string, path: string, method = "GET", body?: unknown): Promise<T> => {
    const response = await call(devEnv(email), `/api/f/meal${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await response.json()) as T & { error?: string };
    if (!response.ok) throw new Error(`${response.status} ${json.error}`);
    return json;
  };
  // 家族2人(本人と配偶者)と、子1人
  await api(A, "/people");
  await api(B, "/people");
  const people = await api<Person[]>(A, "/people", "POST", { name: "テスト子" });
  const self = people.find((p) => p.isSelf)!;
  const spouse = people.find((p) => !p.isSelf && p.hasLogin)!;
  const child = people.find((p) => !p.hasLogin)!;
  const food = await api<{ id: number }>(A, "/foods", "POST", {
    name: "テストカレー",
    brand: "",
    baseLabel: "1皿",
    baseGrams: 300,
    kcal: 600,
    protein: 20,
    fat: 20,
    carbs: 80,
  });
  const as = <T>(path: string, method = "GET", body?: unknown) => api<T>(A, path, method, body);
  return { call, api: as, accessEnv, self, spouse, child, food };
}

describe("家族の分をまとめて記録する(13-15)", () => {
  it("選んだ人ごとに、それぞれの量で1件ずつ記録する。返すのは開いていた人の1日", async () => {
    const { api, self, spouse, child, food } = await setup();
    const day = await api<DayState>("/entries", "POST", {
      personId: self.id,
      date: "2026-12-05",
      slot: "dinner",
      foodId: food.id,
      ratio: 100,
      people: [
        { personId: self.id, ratio: 100 },
        { personId: spouse.id, ratio: 100 },
        { personId: child.id, ratio: 50 },
      ],
    });
    expect(day.personId).toBe(self.id);
    expect(day.entries.map((e) => e.ratio)).toEqual([100]);
    const childDay = await api<DayState>(`/day?date=2026-12-05&person=${child.id}`);
    expect(childDay.entries).toMatchObject([{ name: "テストカレー", ratio: 50 }]);
    const spouseDay = await api<DayState>(`/day?date=2026-12-05&person=${spouse.id}`);
    expect(spouseDay.entries).toHaveLength(1);
  });

  it("記録は作った記録の ID を返し、その ID で消せば取り消しになる(2回目の＋は取り消し。2026-12-19)", async () => {
    const { api, self, spouse, child, food } = await setup();
    const both = await api<RecordResult>("/entries", "POST", {
      personId: self.id,
      date: "2026-12-06",
      slot: "lunch",
      foodId: food.id,
      ratio: 100,
      people: [
        { personId: self.id, ratio: 100 },
        { personId: child.id, ratio: 50 },
      ],
    });
    expect(both.created).toHaveLength(2);
    const batch = await api<RecordResult>("/entries/batch", "POST", {
      personId: self.id,
      date: "2026-12-06",
      slot: "dinner",
      items: [{ foodId: food.id, ratio: 100 }, { foodId: food.id, ratio: 50 }],
      personIds: [self.id, spouse.id],
    });
    expect(batch.created).toHaveLength(4);
    expect(batch.entries).toHaveLength(3);
    // 取り消し: 最後の1回分(まとめて記録した4件)だけ消え、その前の記録は残る
    await api<DayState>("/entries/delete", "POST", { ids: batch.created });
    const day = await api<DayState>(`/day?date=2026-12-06&person=${self.id}`);
    expect(day.entries.map((e) => e.slot)).toEqual(["lunch"]);
    expect((await api<DayState>(`/day?date=2026-12-06&person=${spouse.id}`)).entries).toHaveLength(0);
    expect((await api<DayState>(`/day?date=2026-12-06&person=${child.id}`)).entries).toHaveLength(1);
  });

  it("履歴は記録した新しい順(前の日の分をあとから記録しても上)。まだ食べていないマイメニューは、その下(2026-12-26)", async () => {
    const { api, self, food } = await setup();
    const other = await api<{ id: number }>("/foods", "POST", { name: "テスト焼きそば", brand: "", baseLabel: "1皿", baseGrams: null, kcal: 500, protein: 15, fat: 18, carbs: 70 });
    const unrecorded = await api<{ id: number }>("/foods", "POST", { name: "テストみそ汁", brand: "", baseLabel: "1杯", baseGrams: null, kcal: 40, protein: 3, fat: 1, carbs: 4 });
    await api("/entries", "POST", { personId: self.id, date: "2026-12-10", slot: "lunch", foodId: other.id, ratio: 100 });
    // あとから、前の日の分を記録
    await api("/entries", "POST", { personId: self.id, date: "2026-12-08", slot: "dinner", foodId: food.id, ratio: 100 });
    const history = await api<{ items: HistoryItem[] }>(`/history?person=${self.id}`);
    expect(history.items.map((h) => [h.food.id, h.date])).toEqual([
      [food.id, "2026-12-08"],
      [other.id, "2026-12-10"],
      [unrecorded.id, null],
    ]);
  });

  it("まとめて食事区分を変える(2026-12-26)。日付・量・人はそのまま", async () => {
    const { api, self, food } = await setup();
    const one = await api<RecordResult>("/entries", "POST", { personId: self.id, date: "2026-12-09", slot: "breakfast", foodId: food.id, ratio: 80 });
    const two = await api<RecordResult>("/entries", "POST", { personId: self.id, date: "2026-12-09", slot: "snack", foodId: food.id, ratio: 50 });
    const result = await api<{ changed: number; day: DayState }>("/entries/slot", "POST", { entryIds: [...one.created, ...two.created], slot: "lunch" });
    expect(result.changed).toBe(2);
    expect(result.day.entries.map((e) => [e.slot, e.ratio])).toEqual([
      ["lunch", 80],
      ["lunch", 50],
    ]);
    await expect(api("/entries/slot", "POST", { entryIds: one.created, slot: "brunch" })).rejects.toThrow("400");
    await expect(api("/entries/slot", "POST", { entryIds: [], slot: "lunch" })).rejects.toThrow("400");
  });

  it("マイメニューの食品は、まだ食べていなくても履歴に出る(登録した日の新しい順。食べたあとは前回の記録で並ぶ。2026-12-19)", async () => {
    const { api, self, food } = await setup();
    // 登録しただけ(まだ食べていない)→ 履歴の先頭に、date は null で出る。検索語で絞れる
    const history = await api<{ items: HistoryItem[] }>(`/history?person=${self.id}`);
    expect(history.items.map((h) => [h.food.id, h.date, h.ratio])).toEqual([[food.id, null, 100]]);
    expect((await api<{ items: HistoryItem[] }>(`/history?person=${self.id}&q=${encodeURIComponent("ラーメン")}`)).items).toEqual([]);
    expect((await api<{ items: HistoryItem[] }>(`/history?person=${self.id}&q=${encodeURIComponent("カレー")}`)).items).toHaveLength(1);
    // 食べたら、1件だけ(重ならない)。前回の日と量で出る
    await api("/entries", "POST", { personId: self.id, date: "2026-12-01", slot: "lunch", foodId: food.id, ratio: 80 });
    const after = await api<{ items: HistoryItem[] }>(`/history?person=${self.id}`);
    expect(after.items.map((h) => [h.food.id, h.date, h.ratio])).toEqual([[food.id, "2026-12-01", 80]]);
  });

  it("記録の画面で初めに選んでおく人: 開いていた人は必ず入れ、前回いっしょに記録した人も入れる(2026-12-15)", () => {
    const people = [1, 2, 3].map((id) => ({ id }) as Person);
    const ids = (saved: number[], open: number | null) => portionsOf(startChoice(saved, open), people, 100).map((p) => p.personId);
    expect(ids([1], 3)).toEqual([1, 3]); // 前回は自分だけ。子の画面から開いた → 自分と子
    expect(ids([1, 2], 2)).toEqual([1, 2]);
    expect(ids([], 3)).toEqual([3]);
    expect(ids([2], null)).toEqual([2]);
  });

  it("people が無ければ今までどおり1人。家族でない人・同じ人の重なり・量の範囲の外は受け付けない", async () => {
    const { api, self, child, food } = await setup();
    const one = await api<DayState>("/entries", "POST", { personId: self.id, date: "2026-12-05", slot: "lunch", foodId: food.id, ratio: 150 });
    expect(one.entries.map((e) => e.ratio)).toEqual([150]);
    const base = { personId: self.id, date: "2026-12-05", slot: "lunch", foodId: food.id };
    await expect(api("/entries", "POST", { ...base, people: [{ personId: 999, ratio: 100 }] })).rejects.toThrow("400");
    await expect(
      api("/entries", "POST", { ...base, people: [{ personId: child.id, ratio: 100 }, { personId: child.id, ratio: 100 }] }),
    ).rejects.toThrow("400");
    await expect(api("/entries", "POST", { ...base, people: [{ personId: child.id, ratio: 0 }] })).rejects.toThrow("400");
    await expect(api("/entries", "POST", { ...base, people: [] })).rejects.toThrow("400");
  });

  it("記録の詳細で、食べた人を変えられる(間違えて自分に記録したとき。2026-12-15)。返すのは移した先の人の1日", async () => {
    const { api, self, spouse, food } = await setup();
    const mine = await api<DayState>("/entries", "POST", { personId: self.id, date: "2026-12-05", slot: "lunch", foodId: food.id, ratio: 80 });
    const id = mine.entries[0]!.id;
    const detail = await api<EntryDetail>(`/entries/${id}`);
    expect(detail.people.map((p) => p.id)).toEqual(expect.arrayContaining([self.id, spouse.id]));
    const moved = await api<DayState>(`/entries/${id}`, "PATCH", { personId: spouse.id, slot: "dinner" });
    expect(moved.personId).toBe(spouse.id);
    expect(moved.entries).toMatchObject([{ id, slot: "dinner", ratio: 80 }]);
    expect((await api<DayState>(`/day?date=2026-12-05&person=${self.id}`)).entries).toEqual([]);
    await expect(api(`/entries/${id}`, "PATCH", { personId: 999 })).rejects.toThrow("400");
    await expect(api(`/entries/${id}`, "PATCH", { personId: "2" })).rejects.toThrow("400");
  });

  it("まとめて食べた人を変える(2026-12-18)。返すのは元の人の1日。家族にいない人は 400", async () => {
    const { api, self, spouse, food } = await setup();
    await api("/entries", "POST", { personId: self.id, date: "2026-12-05", slot: "lunch", foodId: food.id, ratio: 100 });
    const day = await api<DayState>("/entries", "POST", { personId: self.id, date: "2026-12-05", slot: "dinner", foodId: food.id, ratio: 50 });
    const ids = day.entries.map((e) => e.id);
    await expect(api("/entries/move", "POST", { entryIds: ids, personId: 999 })).rejects.toThrow("400");
    const result = await api<{ moved: number; day: DayState }>("/entries/move", "POST", { entryIds: ids, personId: spouse.id });
    expect(result.moved).toBe(2);
    expect(result.day.personId).toBe(self.id);
    expect(result.day.entries).toEqual([]);
    const spouseDay = await api<DayState>(`/day?date=2026-12-05&person=${spouse.id}`);
    expect(spouseDay.entries.map((e) => [e.slot, e.ratio])).toEqual([
      ["lunch", 100],
      ["dinner", 50],
    ]);
  });

  it("記録の詳細からのコピーは、画面の区分・時刻・量・備考で写す。元の記録はそのまま(2026-12-18)", async () => {
    const { api, self, child, food } = await setup();
    const day = await api<DayState>("/entries", "POST", { personId: self.id, date: "2026-12-05", slot: "lunch", foodId: food.id, ratio: 100 });
    const id = day.entries[0]!.id;
    await api("/entries/copy", "POST", { entryIds: [id], personIds: [child.id], date: "2026-12-06", slot: "dinner", time: "19:00", ratio: 50, note: "半分" });
    const childDay = await api<DayState>(`/day?date=2026-12-06&person=${child.id}`);
    expect(childDay.entries).toMatchObject([{ slot: "dinner", time: "19:00", ratio: 50, note: "半分" }]);
    expect((await api<DayState>(`/day?date=2026-12-05&person=${self.id}`)).entries).toMatchObject([{ id, slot: "lunch", ratio: 100 }]);
    await expect(api("/entries/copy", "POST", { entryIds: [id], personIds: [child.id], date: null, slot: "dinner", time: null, ratio: 0, note: null })).rejects.toThrow("400");
  });

  it("メニューグループのまとめての記録も、選んだ人全員に同じ量で入れる", async () => {
    const { api, self, child, food } = await setup();
    await api("/entries/batch", "POST", {
      personId: self.id,
      date: "2026-12-05",
      slot: "breakfast",
      items: [{ foodId: food.id, ratio: 50 }],
      personIds: [self.id, child.id],
    });
    const childDay = await api<DayState>(`/day?date=2026-12-05&person=${child.id}`);
    expect(childDay.entries).toMatchObject([{ ratio: 50, slot: "breakfast" }]);
    await expect(
      api("/entries/batch", "POST", { personId: self.id, date: "2026-12-05", slot: "breakfast", items: [{ foodId: food.id, ratio: 50 }], personIds: [999] }),
    ).rejects.toThrow("400");
  });
});

describe("体重(手順5)", () => {
  it("ショートカットの口: 合言葉があれば Access のログインなしで届き、合言葉の持ち主の分として全部残す", async () => {
    const { call, api, accessEnv, self } = await setup();
    const { key } = await api<{ key: string }>("/keys/weight", "POST");
    const send = (auth: string | null, body: string) =>
      call(accessEnv, "/api/open/meal/weights", { method: "POST", headers: { "Content-Type": "text/plain", ...(auth ? { Authorization: auth } : {}) }, body });
    expect((await send(null, "2026-12-05T07:00:00+09:00 72")).status).toBe(401);
    expect((await send(`Bearer ${generateAccessKey()}`, "2026-12-05T07:00:00+09:00 72")).status).toBe(401);
    // ほかの API は、今までどおり Access のログインが要る
    expect((await call(accessEnv, "/api/f/meal/people")).ok).toBe(false);

    const lines = "2026-12-05T21:00:00+09:00 72.8\n2026-12-05T07:10:00+09:00 72.4\n2026-12-04T07:05:00+09:00 72.9";
    const ok = await send(`Bearer ${key}`, lines);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ saved: 3, skipped: 0 });
    // 同じものをもう一度送っても増えない
    await send(`Bearer ${key}`, lines);
    const { weights } = await api<{ weights: WeightRecord[] }>(`/weights?person=${self.id}`);
    expect(weights.map((w) => `${w.date} ${w.time} ${w.kg}`)).toEqual(["2026-12-05 21:00 72.8", "2026-12-05 07:10 72.4", "2026-12-04 07:05 72.9"]);
    expect(weights.every((w) => w.source === "shortcut")).toBe(true);

    // 合言葉を消すと、もう使えない
    await api("/keys/weight", "DELETE");
    expect((await send(`Bearer ${key}`, lines)).status).toBe(401);
  });

  it("グラフ: 日ごとの摂取カロリーと、その日いちばん早い時刻の体重。目標の画面には最新の体重を返す", async () => {
    const { api, self, food } = await setup();
    const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(new Date());
    await api("/weights", "POST", { personId: self.id, date: today, time: "21:00", kg: 73 });
    await api("/weights", "POST", { personId: self.id, date: today, time: "06:30", kg: 72.2, bodyFat: 18 });
    await api("/entries", "POST", { personId: self.id, date: today, slot: "lunch", foodId: food.id, ratio: 150 });
    const trend = await api<{ days: TrendDay[] }>(`/trend?person=${self.id}&days=7`);
    expect(trend.days).toEqual([{ date: today, kcal: 900, entries: 1, imported: false, weight: 72.2, steps: null }]);
    const goal = await api<{ goal: Goal | null; latestWeight: WeightRecord | null }>(`/goal?person=${self.id}`);
    expect(goal.latestWeight).toMatchObject({ kg: 73, time: "21:00" });
    await expect(api("/weights", "POST", { personId: self.id, date: today, kg: 3 })).rejects.toThrow("400");
    await expect(api("/weights", "POST", { personId: self.id, date: today, kg: 70, bodyFat: 90 })).rejects.toThrow("400");
  });

  it("プロモードの目標は、モードとテンプレートを残す", async () => {
    const { api, self } = await setup();
    const saved = await api<{ goal: Goal }>("/goal", "PUT", {
      personId: self.id,
      mode: "pro",
      template: "mild_cut",
      weight: 70,
      proteinPerKg: 1.8,
      kcal: 2000,
      protein: 126,
      fat: 55.6,
      carbs: 223.9,
    });
    expect(saved.goal).toMatchObject({ mode: "pro", template: "mild_cut", proteinPerKg: 1.8 });
    const free = await api<{ goal: Goal }>("/goal", "PUT", { personId: self.id, mode: "free", template: "cut", kcal: 2000, protein: 100, fat: 60, carbs: 245 });
    expect(free.goal).toMatchObject({ mode: "free", template: null });
  });
});

describe("Claude のコネクタ(手順6の写真登録)", () => {
  async function mcpSetup() {
    const s = await setup();
    const { key } = await s.api<{ key: string }>("/keys/mcp", "POST");
    const rpc = (body: unknown, headers: Record<string, string> = {}, auth = `Bearer ${key}`) =>
      s.call(s.accessEnv, "/api/open/meal/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: auth, ...headers },
        body: JSON.stringify(body),
      });
    return { ...s, key, rpc };
  }
  const meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" }, "io.modelcontextprotocol/clientCapabilities": {} };
  const modern = (method: string, name?: string) => ({ "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": method, ...(name ? { "Mcp-Name": name } : {}) });

  it("合言葉が無い・違うときは 401。体重の合言葉では使えない", async () => {
    const { rpc, api } = await mcpSetup();
    const { key: weightKey } = await api<{ key: string }>("/keys/weight", "POST");
    expect((await rpc({ jsonrpc: "2.0", id: 1, method: "tools/list" }, {}, "")).status).toBe(401);
    expect((await rpc({ jsonrpc: "2.0", id: 1, method: "tools/list" }, {}, `Bearer ${weightKey}`)).status).toBe(401);
  });

  it("古い版: initialize → 通知は 202 → tools/list", async () => {
    const { rpc } = await mcpSetup();
    const init = await rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } });
    expect(await init.json()).toMatchObject({ id: 1, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "sabu6-meal" } } });
    expect((await rpc({ jsonrpc: "2.0", method: "notifications/initialized" })).status).toBe(202);
    const list = (await (await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" }, { "MCP-Protocol-Version": "2025-06-18" })).json()) as {
      result: { tools: { name: string; annotations: { readOnlyHint: boolean } }[] };
    };
    expect(list.result.tools.map((t) => [t.name, t.annotations.readOnlyHint])).toEqual([
      ["search_foods", true],
      ["register_food", false],
    ]);
    const unknownVersion = await rpc({ jsonrpc: "2.0", id: 3, method: "initialize", params: { protocolVersion: "2099-01-01" } });
    expect(((await unknownVersion.json()) as { result: { protocolVersion: string } }).result.protocolVersion).toBe("2025-11-25");
  });

  it("新しい版(2026-07-28): server/discover、ヘッダーと本文の食い違い、知らない版、知らないメソッド", async () => {
    const { rpc } = await mcpSetup();
    const discover = await rpc({ jsonrpc: "2.0", id: 1, method: "server/discover", params: { _meta: meta } }, modern("server/discover"));
    expect(await discover.json()).toMatchObject({ result: { resultType: "complete", supportedVersions: expect.arrayContaining(["2026-07-28", "2025-11-25"]) } });
    const mismatch = await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list", params: { _meta: meta } }, modern("tools/call"));
    expect(mismatch.status).toBe(400);
    expect(await mismatch.json()).toMatchObject({ error: { code: -32020 } });
    const old = { ...meta, "io.modelcontextprotocol/protocolVersion": "2030-01-01" };
    const unsupported = await rpc({ jsonrpc: "2.0", id: 3, method: "tools/list", params: { _meta: old } }, { ...modern("tools/list"), "MCP-Protocol-Version": "2030-01-01" });
    expect(unsupported.status).toBe(400);
    expect(await unsupported.json()).toMatchObject({ error: { code: -32022, data: { requested: "2030-01-01" } } });
    const missing = await rpc({ jsonrpc: "2.0", id: 4, method: "prompts/list", params: { _meta: meta } }, modern("prompts/list"));
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ error: { code: -32601 } });
  });

  it("register_food で家族の食品(写真登録)になり、search_foods で見つかる。値がおかしければ isError", async () => {
    const { rpc, api } = await mcpSetup();
    const args = { name: "テストプロテインバー", brand: "テスト製菓", base_label: "1本", base_grams: 45, kcal: 190, protein: 15.2, fat: 7.1, carbs: 18.4 };
    const call = (name: string, a: unknown, id: number) =>
      rpc({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: a, _meta: meta } }, modern("tools/call", name));
    const registered = (await (await call("register_food", args, 1)).json()) as { result: { resultType: string; isError: boolean; content: { text: string }[] } };
    expect(registered.result).toMatchObject({ resultType: "complete", isError: false });
    expect(registered.result.content[0]!.text).toContain("1本(45g)あたり 190 kcal");
    const { foods } = await api<{ foods: { name: string; kind: string }[] }>(`/foods/search?q=${encodeURIComponent("プロテインバー")}`);
    expect(foods).toMatchObject([{ name: "テストプロテインバー", kind: "photo" }]);
    const found = (await (await call("search_foods", { query: "プロテインバー" }, 2)).json()) as { result: { content: { text: string }[] } };
    expect(found.result.content[0]!.text).toContain("テストプロテインバー(テスト製菓)");
    const bad = (await (await call("register_food", { ...args, kcal: "たくさん" }, 3)).json()) as { result: { isError: boolean } };
    expect(bad.result.isError).toBe(true);
    // Mcp-Name は base64 の形でも受け付ける
    const encoded = `=?base64?${btoa("search_foods")}?=`;
    const viaBase64 = await rpc(
      { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "search_foods", arguments: { query: "x" }, _meta: meta } },
      { ...modern("tools/call"), "Mcp-Name": encoded },
    );
    expect(viaBase64.status).toBe(200);
  });

  it("GET は 405、違う Origin は 403、まとめて送る(配列)は 400", async () => {
    const { call, accessEnv, key, rpc } = await mcpSetup();
    expect((await call(accessEnv, "/api/open/meal/mcp", { headers: { Authorization: `Bearer ${key}` } })).status).toBe(405);
    expect((await rpc({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { Origin: "https://evil.example.invalid" })).status).toBe(403);
    expect((await rpc({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { Origin: "https://claude.ai" })).status).toBe(200);
    expect((await rpc([{ jsonrpc: "2.0", id: 1, method: "tools/list" }])).status).toBe(400);
  });

  it("口を持たない機能や、知らない口は、ログインなしで 404(ログイン画面を出さない)", async () => {
    const { call, accessEnv } = await mcpSetup();
    expect((await call(accessEnv, "/api/open/meal/unknown", { method: "POST" })).status).toBe(404);
    expect((await call(accessEnv, "/api/open/weather/x")).status).toBe(404);
  });
});
