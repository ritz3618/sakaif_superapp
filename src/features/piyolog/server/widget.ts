/**
 * iPhone のウィジェットに載せる値(引き継ぎメモ 12 節)。
 * - 授乳: 前回の飲み始めからの経過(iPhone 側で数える)、前回の量、次の目安(前回 + 授乳の通知の間隔)。
 *   目安の30分前から小サイズで大きく出し、目安を過ぎたら注意にする(2026-12-01 ユーザー了承)。
 * - おむつ: 最後のおしっこ・うんちからの経過。おむつ替えの通知の間隔を過ぎたら注意。
 * - 活動限界: 起きているなら残り(起きた時刻 + 活動限界)、寝ているなら「睡眠」として寝てからの経過。
 * - 室温・湿度: 行にはせず、基準の外のときだけ短い文で出す(2026-12-01 ユーザー了承)。
 * - 上の段: 設定の誕生日から「生後○日」(生まれた日を0日とする。日本時間の日付で数える)。
 * - 名前は、ぴよログのウィジェットに合わせて「ミルク」「活動」(2026-12-02 ユーザー決定)。
 *   ひと目で分かるよう絵文字を付ける(🍼 ミルク、🧸 活動、🌙 睡眠、🧷 おむつ。赤ちゃんとハートの絵文字は使わない。11-5 の決まりに合わせた)。
 * 返す値は最小限(名前や1日の量は返さない)。
 */
import { jstDate, jstTime } from "../../../core/shared/time";
import type { FeatureRequestContext } from "../../../core/server/feature-api";
import type { FeatureWidgetData, WidgetItemValue } from "../../../core/shared/widget";
import { formatMl } from "../shared/format";
import { DIAPER_TYPES, FEEDING_TYPES, PIYOLOG_SOURCE, ROOM_SOURCE, SLEEP_TYPE, WAKE_TYPE } from "../shared/records";
import type { Metric, Thresholds } from "../shared/room-api";
import { evaluate, situationText } from "../shared/room-thresholds";
import { roomThresholds } from "./room";
import { feedConfig } from "./service";

const MINUTE = 60 * 1000;
/** 授乳を小サイズで大きく出し始める、目安の何分前か */
export const FEEDING_FOCUS_BEFORE_MS = 30 * MINUTE;
/** 室温・湿度の値が、これより古ければ出さない(取得が止まっているときに、古い値で注意しない) */
export const ROOM_MAX_AGE_MS = 30 * MINUTE;

/** 生後の日数(生まれた日が0日)。誕生日が未設定・正しくない・未来なら null */
export function ageInDays(birthDate: string | null, now: number): number | null {
  if (!birthDate || !/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) return null;
  const days = Math.round((Date.parse(`${jstDate(new Date(now))}T00:00:00Z`) - Date.parse(`${birthDate}T00:00:00Z`)) / (24 * 60 * MINUTE));
  return Number.isNaN(days) || days < 0 ? null : days;
}

export interface WidgetInput {
  /** 誕生日(YYYY-MM-DD)。未設定なら null */
  birthDate: string | null;
  feeding: { at: number; value: number | null; unit: string | null } | null;
  diaper: { at: number } | null;
  /** 睡眠の記録(寝る・起きる)のうち最後のもの */
  sleep: { at: number; type: string } | null;
  feedingIntervalMinutes: number;
  diaperIntervalMinutes: number;
  activityLimitMinutes: number;
  room: { metric: Metric; at: number; value: number }[];
  roomThresholds: Thresholds;
}

const iso = (t: number) => new Date(t).toISOString();
const clock = (t: number) => jstTime(new Date(t));

export function piyologWidget(input: WidgetInput, now: number): FeatureWidgetData {
  const items: WidgetItemValue[] = [];
  const age = ageInDays(input.birthDate, now);

  const f = input.feeding;
  if (f) {
    const next = f.at + input.feedingIntervalMinutes * MINUTE;
    const amount = f.value !== null && f.unit === "ml" ? formatMl(f.value) : null;
    items.push({
      key: "feeding",
      label: "ミルク",
      icon: "🍼",
      since: iso(f.at),
      text: amount,
      sub: `次 ${clock(next)}`,
      level: now >= next ? "warn" : now >= next - FEEDING_FOCUS_BEFORE_MS ? "notice" : "normal",
      warnFrom: iso(next),
      focusFrom: iso(next - FEEDING_FOCUS_BEFORE_MS),
      focus: { title: `ミルク・次 ${clock(next)}`, sub: amount ? `前回 ${amount}(${clock(f.at)})` : `前回 ${clock(f.at)}` },
    });
  } else {
    items.push({ key: "feeding", label: "ミルク", icon: "🍼", text: "記録なし", level: "normal" });
  }

  const d = input.diaper;
  if (d) {
    const due = d.at + input.diaperIntervalMinutes * MINUTE;
    items.push({ key: "diaper", label: "おむつ", icon: "🧷", since: iso(d.at), sub: `前回 ${clock(d.at)}`, level: now >= due ? "warn" : "normal", warnFrom: iso(due) });
  } else {
    items.push({ key: "diaper", label: "おむつ", icon: "🧷", text: "記録なし", level: "normal" });
  }

  const s = input.sleep;
  if (s?.type === WAKE_TYPE) {
    const limit = s.at + input.activityLimitMinutes * MINUTE;
    items.push({
      key: "awake",
      label: "活動",
      icon: "🧸",
      until: iso(limit),
      sub: `${clock(s.at)}起床`,
      level: now >= limit ? "warn" : "normal",
      warnFrom: iso(limit),
    });
  } else if (s?.type === SLEEP_TYPE) {
    items.push({ key: "awake", label: "睡眠", icon: "🌙", since: iso(s.at), sub: `${clock(s.at)}から`, level: "normal" });
  }

  const alerts: string[] = [];
  for (const metric of ["temperature", "humidity"] as const) {
    const reading = input.room.find((r) => r.metric === metric);
    if (!reading || now - reading.at > ROOM_MAX_AGE_MS) continue;
    const warning = evaluate(metric, reading.value, input.roomThresholds);
    if (warning) alerts.push(situationText(warning));
  }
  return { headline: age !== null ? [`生後${age}日`] : [], items, alerts };
}

/** データベースから読んで、ウィジェットの値を作る(フィードURLが未設定なら null) */
export async function buildWidget(ctx: FeatureRequestContext, now: Date): Promise<FeatureWidgetData | null> {
  const config = await feedConfig(ctx.settings);
  if (!config.url) return null;
  const [feeding, diaper, sleep, temperature, humidity, intervals, thresholds, birthDate] = await Promise.all([
    ctx.data.latest(PIYOLOG_SOURCE, FEEDING_TYPES),
    ctx.data.latest(PIYOLOG_SOURCE, DIAPER_TYPES),
    ctx.data.latest(PIYOLOG_SOURCE, [SLEEP_TYPE, WAKE_TYPE]),
    ctx.data.latest(ROOM_SOURCE, ["temperature"]),
    ctx.data.latest(ROOM_SOURCE, ["humidity"]),
    ctx.settings.getMany(["feedingIntervalMinutes", "diaperIntervalMinutes", "activityLimitMinutes"]),
    roomThresholds(ctx.settings),
    ctx.settings.get("birthDate"),
  ]);
  const at = (r: { recordedAt: string } | null) => (r ? Date.parse(r.recordedAt) : 0);
  const room = [
    ...(temperature?.value != null ? [{ metric: "temperature" as const, at: at(temperature), value: temperature.value }] : []),
    ...(humidity?.value != null ? [{ metric: "humidity" as const, at: at(humidity), value: humidity.value }] : []),
  ];
  return piyologWidget(
    {
      birthDate: typeof birthDate === "string" ? birthDate : null,
      feeding: feeding ? { at: at(feeding), value: feeding.value, unit: feeding.unit } : null,
      diaper: diaper ? { at: at(diaper) } : null,
      sleep: sleep ? { at: at(sleep), type: sleep.kind } : null,
      feedingIntervalMinutes: intervals.feedingIntervalMinutes as number,
      diaperIntervalMinutes: intervals.diaperIntervalMinutes as number,
      activityLimitMinutes: intervals.activityLimitMinutes as number,
      room,
      roomThresholds: thresholds,
    },
    now.getTime(),
  );
}
