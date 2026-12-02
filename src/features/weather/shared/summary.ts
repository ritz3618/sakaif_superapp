/**
 * ホームのカードの1行と、毎日の通知の文(純粋な計算。テストしやすいようにデータの読み書きと分けている)。
 */
import { formatChange, HOUR_MS, judgeHours, LEVEL_LABEL, LEVEL_RANK, toBands } from "./judge";
import type { Band, HourPoint, Thresholds } from "./types";
import { jstDayOf, jstHourOf } from "./weather-kind";
import { commentLine, NO_PLACE_COMMENT, type CommentSituation } from "./comments";

const DAY_MS = 24 * HOUR_MS;
const JST = 9 * HOUR_MS;

/** 日本時間の、その日の 0時(UTC ミリ秒) */
export function jstDayStart(at: number): number {
  return Math.floor((at + JST) / DAY_MS) * DAY_MS - JST;
}

/** 時(0〜24)。帯の終わりが 0時ちょうどなら 24 と書く */
export function hourLabel(at: number, end = false): number {
  const h = jstHourOf(at);
  return end && h === 0 ? 24 : h;
}

/** 「今日」「明日」「あさって」または「12/4」 */
export function dayWord(at: number, now: number): string {
  const diff = Math.round((jstDayStart(at) - jstDayStart(now)) / DAY_MS);
  if (diff === 0) return "今日";
  if (diff === 1) return "明日";
  if (diff === 2) return "あさって";
  const d = jstDayOf(at);
  return `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
}

function bandText(band: Band): string {
  return `${LEVEL_LABEL[band.level]} ${hourLabel(band.from)}〜${hourLabel(band.to, true)}時(${formatChange(band.change)}hPa)`;
}

/** 細かい予報(1時間ごと)だけで判定した帯 */
export function fineBands(points: readonly HourPoint[], thresholds: Thresholds): Band[] {
  const fine = points.filter((p) => p.resolution === "fine");
  return toBands(judgeHours(fine, thresholds), fine);
}

/** 区間 [from, to) にかかる帯を、区間の中に切り詰めて返す */
export function bandsWithin(bands: readonly Band[], from: number, to: number): Band[] {
  return bands
    .filter((b) => b.to > from && b.from < to)
    .map((b) => ({ ...b, from: Math.max(b.from, from), to: Math.min(b.to, to) }));
}

/**
 * ホームのカードの1行。
 * 例: 「自宅 1021hPa・次の注意 明日3時〜(−2.4)」/「自宅 いま警戒(−3.2)」/「自宅 1021hPa・2日先まで大きな変化なし」
 * 注意以上を「大きな変化」とする(やや注意はカードには出さない)。
 */
export function homeLine(placeName: string, points: readonly HourPoint[], thresholds: Thresholds, now: number): string {
  const currentHour = Math.floor(now / HOUR_MS) * HOUR_MS;
  const current = points.find((p) => p.at === currentHour) ?? null;
  const bands = fineBands(points, thresholds).filter((b) => LEVEL_RANK[b.level] >= LEVEL_RANK.moderate || b.level === "rise");
  const nowBand = bands.find((b) => b.from <= now && now < b.to && b.level !== "rise");
  if (nowBand) return `${placeName} いま${LEVEL_LABEL[nowBand.level]}(${formatChange(nowBand.change)})`;
  const pressure = current?.pressure != null ? `${Math.round(current.pressure)}hPa` : "";
  const head = [placeName, pressure].filter(Boolean).join(" ");
  const horizon = now + 48 * HOUR_MS;
  const next = bands.find((b) => b.from >= now && b.from < horizon && b.level !== "rise");
  if (next) return `${head}・次の${LEVEL_LABEL[next.level]} ${dayWord(next.from, now)}${hourLabel(next.from)}時〜(${formatChange(next.change)})`;
  return `${head}・2日先まで大きな変化なし`;
}

/** 1日分の文(帯が多いときは、強い順に4つまで) */
function dayText(bands: readonly Band[]): string {
  if (bands.length === 0) return "大きな変化なし";
  const top = [...bands]
    .sort((a, b) => LEVEL_RANK[b.level] - LEVEL_RANK[a.level] || a.from - b.from)
    .slice(0, 4)
    .sort((a, b) => a.from - b.from);
  return top.map(bandText).join("、") + (bands.length > top.length ? " ほか" : "");
}

/**
 * 毎日の事前の通知(10-5d、10-5g)に差し込む値。設定した時刻から今日の24時までと、明日1日分の予報を載せる。
 * 注意以上の予報が無い日も送る。文面は messages.ts の型(さぶろーの口調)。低い気圧の時間が無い日は、その行が消える。
 */
export function dailyMessageValues(
  placeName: string,
  points: readonly HourPoint[],
  thresholds: Thresholds,
  now: number,
): { 地点: string; 今日: string; 明日: string; 低い気圧: string } {
  const bands = fineBands(points, thresholds);
  const today = jstDayStart(now);
  const tomorrow = today + DAY_MS;
  const fromHour = Math.floor(now / HOUR_MS) * HOUR_MS;
  const todayBands = bandsWithin(bands, fromHour, tomorrow);
  const tomorrowBands = bandsWithin(bands, tomorrow, tomorrow + DAY_MS);
  const fineEnd = Math.max(...points.filter((p) => p.resolution === "fine").map((p) => p.at), 0);
  const lowHours = points.filter((p) => p.pressure !== null && p.pressure < thresholds.lowPressure && p.at >= fromHour && p.at < tomorrow + DAY_MS);
  return {
    地点: placeName,
    今日: `今日(${hourLabel(fromHour)}〜24時): ${dayText(todayBands)}`,
    明日: `明日: ${dayText(tomorrowBands)}${fineEnd < tomorrow + DAY_MS - HOUR_MS ? "(予報は途中まで)" : ""}`,
    低い気圧: lowHours.length > 0 ? `低い気圧(${thresholds.lowPressure}hPa未満)の時間あり` : "",
  };
}

/** 吹き出しの帯の書き方(「13〜16時に警戒」) */
function bandPhrase(band: Band): string {
  return `${hourLabel(band.from)}〜${hourLabel(band.to, true)}時に${LEVEL_LABEL[band.level]}`;
}

/**
 * 気圧の画面の吹き出し(今日がどんな日か)。細かい予報の帯から作る。さぶろーの口調(2026-12-01 ユーザー決定)。
 * - 1行目: 今日の事実。この先に帯があれば時間と段階(強い順に3つまで)、過ぎていれば「もう過ぎた」、無ければ「変化が小さい」。
 *   低い気圧の時間があれば、それも添える。
 * - 2行目: 18時を過ぎたら、明日の予報。
 * - 最後の行: さぶろーのひとこと(comments.ts。いちばん強い段階か、過ぎた・穏やかで選び、日付ごとに順番に回す)。
 */
/** 今日の状況(吹き出しのひとことを選ぶため)。この先の帯があればいちばん強い段階、過ぎていれば passed、無ければ calm */
export function todaySituation(points: readonly HourPoint[], thresholds: Thresholds, now: number): CommentSituation {
  const today = jstDayStart(now);
  const todays = bandsWithin(fineBands(points, thresholds), today, today + DAY_MS);
  const ahead = todays.filter((b) => b.to > now);
  if (ahead.length > 0) return ahead.reduce((best, b) => (LEVEL_RANK[b.level] > LEVEL_RANK[best.level] ? b : best)).level;
  return todays.length > 0 ? "passed" : "calm";
}

export function todayComment(points: readonly HourPoint[], thresholds: Thresholds, now: number): string {
  if (points.length === 0) return NO_PLACE_COMMENT;
  const bands = fineBands(points, thresholds);
  const today = jstDayStart(now);
  const tomorrow = today + DAY_MS;
  const todays = bandsWithin(bands, today, tomorrow);
  const ahead = todays.filter((b) => b.to > now);
  const pick = (list: readonly Band[]) =>
    [...list]
      .sort((a, b) => LEVEL_RANK[b.level] - LEVEL_RANK[a.level] || a.from - b.from)
      .slice(0, 3)
      .sort((a, b) => a.from - b.from);
  const situation = todaySituation(points, thresholds, now);
  let todayLine: string;
  if (ahead.length > 0) {
    todayLine = `今日は${pick(ahead).map(bandPhrase).join("、")}だよ`;
  } else if (todays.length > 0) {
    todayLine = "今日の大きな変化は、もう過ぎたよ";
  } else {
    todayLine = "今日は1日、気圧の変化が小さいよ";
  }
  const lowToday = points.some((p) => p.at >= Math.max(today, now - HOUR_MS) && p.at < tomorrow && p.pressure !== null && p.pressure < thresholds.lowPressure);
  if (lowToday) todayLine += `。気圧が低め(${thresholds.lowPressure}hPa未満)の時間もあるよ`;
  const lines = [todayLine];
  if (jstHourOf(now) >= 18) {
    const next = bandsWithin(bands, tomorrow, tomorrow + DAY_MS);
    lines.push(next.length > 0 ? `明日は${pick(next).map(bandPhrase).join("、")}だよ` : "明日も大きな変化はなさそうだよ");
  }
  lines.push(commentLine(situation, Math.round(today / DAY_MS)));
  return lines.join("\n");
}
