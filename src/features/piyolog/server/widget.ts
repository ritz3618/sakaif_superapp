/**
 * iPhone のウィジェットに載せる値(引き継ぎメモ 12 節)。
 * - 上の段: 「{名前}・生後Mヶ月d日(生後N日)」。名前と誕生日は、育児ログの設定(子ども)から(2026-12-03 ユーザー決定)。
 * - ミルク: 前回の飲み始めからの経過、前回の量、次の目安(前回 + 授乳の通知の間隔)。
 *   目安の30分前から小サイズで大きく出し、目安を過ぎたら注意にする(2026-12-01 ユーザー了承)。
 * - 活動: 起きているなら起きてからの経過と、次の目安(起きた時刻 + 活動限界)。寝ているなら「睡眠」として寝てからの経過。
 * - 3項目とも、前回の時刻を hh:mm で出す(2026-12-03 ユーザー決定。活動は「起きた」、睡眠は「寝た」)。
 * - おむつ: 最後のおしっこ・うんちからの経過と、次の目安(最後 + おむつ替えの通知の間隔)。
 * - 中・大サイズの横並びに、今日(0時から)の集計を絵文字つきで添える(2026-12-02 ユーザー決定):
 *   ミルクの回数と量、睡眠と活動の合計時間、うんちとおしっこの回数(おむつ替えの回数ではない)。
 * - 室温・湿度: 行にはせず、基準の外のときだけ短い文で出す(2026-12-01 ユーザー了承)。
 * - 名前は、ぴよログのウィジェットに合わせて「ミルク」「活動」。絵文字は 🍼 🧸 🌙 🧷
 *   (赤ちゃんとハートの絵文字は使わない。11-5 の決まりに合わせた)。
 * 返す値は最小限(赤ちゃんの名前は、上の段に出すために返す。誕生日そのものは返さない)。
 */
import { DAY_MS, jstDate, jstStartOfDay, jstTime } from "../../../core/shared/time";
import type { FeatureRequestContext } from "../../../core/server/feature-api";
import type { FeatureWidgetData, WidgetItemValue } from "../../../core/shared/widget";
import type { DayMetrics } from "../shared/api";
import { formatMl } from "../shared/format";
import { DIAPER_TYPES, FEEDING_TYPES, PIYOLOG_SOURCE, ROOM_SOURCE, SLEEP_TYPE, WAKE_TYPE } from "../shared/records";
import type { Metric, Thresholds } from "../shared/room-api";
import { evaluate, situationText } from "../shared/room-thresholds";
import { roomThresholds } from "./room";
import { feedConfig } from "./service";
import { metricsBetween, sleepIntervals, timelineDay } from "./stats";

const MINUTE = 60 * 1000;
/** 授乳を小サイズで大きく出し始める、目安の何分前か */
export const FEEDING_FOCUS_BEFORE_MS = 30 * MINUTE;
/** 室温・湿度の値が、これより古ければ出さない(取得が止まっているときに、古い値で注意しない) */
export const ROOM_MAX_AGE_MS = 30 * MINUTE;

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** 生後の日数(生まれた日が0日)。誕生日が未設定・正しくない・未来なら null */
export function ageInDays(birthDate: string | null, now: number): number | null {
  if (!birthDate || !DATE_PATTERN.test(birthDate)) return null;
  const days = Math.round((Date.parse(`${jstDate(new Date(now))}T00:00:00Z`) - Date.parse(`${birthDate}T00:00:00Z`)) / DAY_MS);
  return Number.isNaN(days) || days < 0 ? null : days;
}

/**
 * 生後の月数と日数(日本時間の日付で数える)。生まれた日は0カ月0日。
 * 例: 10/18 生まれなら、11/18 で1カ月0日、12/1 で1カ月13日。
 * 月末に生まれたとき、その日が無い月は月末とみなす(1/31 生まれは、2/28 で1カ月0日)。
 */
export function ageInMonthsDays(birthDate: string | null, now: number): { months: number; days: number } | null {
  const birth = birthDate ? DATE_PATTERN.exec(birthDate) : null;
  const today = DATE_PATTERN.exec(jstDate(new Date(now)));
  if (!birth || !today || ageInDays(birthDate, now) === null) return null;
  const [by, bm, bd] = [Number(birth[1]), Number(birth[2]), Number(birth[3])];
  const [ty, tm, td] = [Number(today[1]), Number(today[2]), Number(today[3])];
  // その月の誕生日にあたる日(無い日は月末)
  const anchorDay = (y: number, m: number) => Math.min(bd, new Date(Date.UTC(y, m, 0)).getUTCDate());
  let months = (ty - by) * 12 + (tm - bm);
  if (td < anchorDay(ty, tm)) months--;
  const ay = by + Math.floor((bm - 1 + months) / 12);
  const am = ((bm - 1 + months) % 12) + 1;
  const anchor = Date.UTC(ay, am - 1, anchorDay(ay, am));
  const days = Math.round((Date.UTC(ty, tm - 1, td) - anchor) / DAY_MS);
  return { months, days };
}

/**
 * 上の段の文。例: 「りっちゃん・生後2ヶ月22日(生後84日)」(2026-12-03 ユーザー決定)。
 * かっこの中は、生まれてからの日数の合計(生まれた日を0日)。名前が無ければ「生後2ヶ月22日(生後84日)」
 */
export function headlineText(name: string, birthDate: string | null, now: number): string | null {
  const age = ageInMonthsDays(birthDate, now);
  const total = ageInDays(birthDate, now);
  const trimmed = name.trim();
  if (!age || total === null) return trimmed || null;
  const ageText = `生後${age.months}ヶ月${age.days}日(生後${total}日)`;
  return trimmed ? `${trimmed}・${ageText}` : ageText;
}

/** 「9h 30m」(分は切り捨て) */
function hoursMinutes(minutes: number): string {
  const m = Math.max(0, Math.floor(minutes));
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`;
}

export interface WidgetInput {
  /** 赤ちゃんの名前(未設定なら空) */
  babyName: string;
  /** 誕生日(YYYY-MM-DD)。未設定なら null */
  birthDate: string | null;
  feeding: { at: number; value: number | null; unit: string | null } | null;
  diaper: { at: number } | null;
  /** 睡眠の記録(寝る・起きる)のうち最後のもの */
  sleep: { at: number; type: string } | null;
  feedingIntervalMinutes: number;
  diaperIntervalMinutes: number;
  activityLimitMinutes: number;
  /** 今日(0時から今まで)の集計。awakeMinutes は起きていた時間の合計(記録がある範囲) */
  today: (DayMetrics & { awakeMinutes: number }) | null;
  room: { metric: Metric; at: number; value: number }[];
  roomThresholds: Thresholds;
}

const iso = (t: number) => new Date(t).toISOString();
const clock = (t: number) => jstTime(new Date(t));

export function piyologWidget(input: WidgetInput, now: number): FeatureWidgetData {
  const items: WidgetItemValue[] = [];
  const t = input.today;

  const f = input.feeding;
  // 回数は 🍼、量は「計」(2026-12-03 ユーザー決定)
  const feedingStats = t ? [{ icon: "🍼", text: `${t.feedingCount}回` }, { icon: "計", text: formatMl(t.feedingMl) }] : null;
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
      stats: feedingStats,
    });
  } else {
    items.push({ key: "feeding", label: "ミルク", icon: "🍼", text: "記録なし", level: "normal", stats: feedingStats });
  }

  const s = input.sleep;
  const sleepStats = t ? [{ icon: "😴", text: hoursMinutes(t.sleepMinutes) }, { icon: "☀️", text: hoursMinutes(t.awakeMinutes) }] : null;
  if (s?.type === WAKE_TYPE) {
    const limit = s.at + input.activityLimitMinutes * MINUTE;
    items.push({
      key: "awake",
      label: "活動",
      icon: "🧸",
      since: iso(s.at),
      sinceLabel: "起きた",
      sub: `次 ${clock(limit)}`,
      level: now >= limit ? "warn" : "normal",
      warnFrom: iso(limit),
      stats: sleepStats,
    });
  } else if (s?.type === SLEEP_TYPE) {
    items.push({ key: "awake", label: "睡眠", icon: "🌙", since: iso(s.at), sinceLabel: "寝た", level: "normal", stats: sleepStats });
  }

  const d = input.diaper;
  const diaperStats = t ? [{ icon: "💩", text: `${t.poopCount}回` }, { icon: "💧", text: `${t.peeCount}回` }] : null;
  if (d) {
    const due = d.at + input.diaperIntervalMinutes * MINUTE;
    items.push({
      key: "diaper",
      label: "おむつ",
      icon: "🧷",
      since: iso(d.at),
      sub: `次 ${clock(due)}`,
      level: now >= due ? "warn" : "normal",
      warnFrom: iso(due),
      stats: diaperStats,
    });
  } else {
    items.push({ key: "diaper", label: "おむつ", icon: "🧷", text: "記録なし", level: "normal", stats: diaperStats });
  }

  const alerts: string[] = [];
  for (const metric of ["temperature", "humidity"] as const) {
    const reading = input.room.find((r) => r.metric === metric);
    if (!reading || now - reading.at > ROOM_MAX_AGE_MS) continue;
    const warning = evaluate(metric, reading.value, input.roomThresholds);
    if (warning) alerts.push(situationText(warning));
  }
  const headline = headlineText(input.babyName, input.birthDate, now);
  return { headline: headline ? [headline] : [], items, alerts };
}

/** 今日(0時から今まで)の集計。日をまたぐ睡眠のため、昨日の0時から読む */
async function todayMetrics(ctx: FeatureRequestContext, now: Date): Promise<WidgetInput["today"]> {
  const todayStart = jstStartOfDay(now).getTime();
  const [rows, earliest] = await Promise.all([
    ctx.data.query(PIYOLOG_SOURCE, { from: new Date(todayStart - DAY_MS).toISOString() }),
    ctx.data.earliestAt(PIYOLOG_SOURCE),
  ]);
  const records = rows.map((r) => ({ type: r.kind, at: Date.parse(r.recordedAt), value: r.value, unit: r.unit }));
  const intervals = sleepIntervals(records, now.getTime());
  const metrics = metricsBetween(records, intervals, todayStart, now.getTime());
  const day = timelineDay(records, intervals, todayStart, now.getTime(), earliest ? Date.parse(earliest) : null);
  const awakeMinutes = day.awake.reduce((sum, span) => sum + (span.end - span.start), 0);
  return { ...metrics, awakeMinutes };
}

/** データベースから読んで、ウィジェットの値を作る(フィードURLが未設定なら null) */
export async function buildWidget(ctx: FeatureRequestContext, now: Date): Promise<FeatureWidgetData | null> {
  const config = await feedConfig(ctx.settings);
  if (!config.url) return null;
  const [feeding, diaper, sleep, temperature, humidity, settings, thresholds, today] = await Promise.all([
    ctx.data.latest(PIYOLOG_SOURCE, FEEDING_TYPES),
    ctx.data.latest(PIYOLOG_SOURCE, DIAPER_TYPES),
    ctx.data.latest(PIYOLOG_SOURCE, [SLEEP_TYPE, WAKE_TYPE]),
    ctx.data.latest(ROOM_SOURCE, ["temperature"]),
    ctx.data.latest(ROOM_SOURCE, ["humidity"]),
    ctx.settings.getMany(["feedingIntervalMinutes", "diaperIntervalMinutes", "activityLimitMinutes", "babyName", "birthDate"]),
    roomThresholds(ctx.settings),
    todayMetrics(ctx, now),
  ]);
  const at = (r: { recordedAt: string } | null) => (r ? Date.parse(r.recordedAt) : 0);
  const room = [
    ...(temperature?.value != null ? [{ metric: "temperature" as const, at: at(temperature), value: temperature.value }] : []),
    ...(humidity?.value != null ? [{ metric: "humidity" as const, at: at(humidity), value: humidity.value }] : []),
  ];
  return piyologWidget(
    {
      babyName: typeof settings.babyName === "string" ? settings.babyName : "",
      birthDate: typeof settings.birthDate === "string" ? settings.birthDate : null,
      feeding: feeding ? { at: at(feeding), value: feeding.value, unit: feeding.unit } : null,
      diaper: diaper ? { at: at(diaper) } : null,
      sleep: sleep ? { at: at(sleep), type: sleep.kind } : null,
      feedingIntervalMinutes: settings.feedingIntervalMinutes as number,
      diaperIntervalMinutes: settings.diaperIntervalMinutes as number,
      activityLimitMinutes: settings.activityLimitMinutes as number,
      today,
      room,
      roomThresholds: thresholds,
    },
    now.getTime(),
  );
}
