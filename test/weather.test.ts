/** 天気・気圧の機能の、純粋な計算のテスト(架空のデータ) */
import { describe, expect, it } from "vitest";
import {
  DEFAULT_THRESHOLDS,
  effectiveThresholds,
  formatChange,
  HOUR_MS,
  judgeHours,
  levelOf,
  sixHourBlocks,
  snapshotAt,
  toBands,
} from "../src/features/weather/shared/judge";
import { learnCandidates, type ExposureHour } from "../src/features/weather/shared/learning";
import { bandsWithin, dailyMessageValues, dayWord, homeLine, jstDayStart, todayComment } from "../src/features/weather/shared/summary";
import type { HourPoint } from "../src/features/weather/shared/types";
import { COMMENT_LINES } from "../src/features/weather/shared/comments";
import { messageProblems } from "../src/core/shared/messages";
import { popBetween, roundPop, summarizeDay, summarizeDays, windName } from "../src/features/weather/shared/weather-kind";
import { buildPopUrl, buildUrl, parsePop, parseResponse, weatherKindFromWmo } from "../src/features/weather/server/open-meteo";
import { jmaDayWeather, jmaTelop } from "../src/features/weather/shared/jma-telops";
import { areaOfMuni, parseWeekly } from "../src/features/weather/server/jma";
import { parseGsi, parseOpenMeteo, shortName } from "../src/features/weather/server/geocode";
import { packPoints, unpackPoints } from "../src/features/weather/server/repo";
import { mergePoints, placeTimeline } from "../src/features/weather/server/service";
import { nearestPlace } from "../src/features/weather/shared/geo";

/** 2026-12-01 0:00(日本時間) */
const DAY0 = Date.parse("2026-11-30T15:00:00Z");
const at = (hour: number) => DAY0 + hour * HOUR_MS;

function series(pressures: number[], startHour = 0, resolution: HourPoint["resolution"] = "fine"): HourPoint[] {
  return pressures.map((pressure, i) => ({
    at: at(startHour + i),
    pressure,
    temperature: 10,
    weather: "clear",
    precipitation: 0,
    humidity: 50,
    isDay: true,
    resolution,
  }));
}

describe("判定の段階", () => {
  const t = DEFAULT_THRESHOLDS;
  it("3時間の下降は 1・2・3hPa で、やや注意・注意・警戒", () => {
    expect(levelOf(-0.9, null, t)).toBe("none");
    expect(levelOf(-1.0, null, t)).toBe("slight");
    expect(levelOf(-2.0, null, t)).toBe("moderate");
    expect(levelOf(-3.0, null, t)).toBe("severe");
  });
  it("上昇は 1.5hPa 以上で上昇注意の1段階", () => {
    expect(levelOf(1.4, null, t)).toBe("none");
    expect(levelOf(1.5, null, t)).toBe("rise");
    expect(levelOf(4, null, t)).toBe("rise");
  });
  it("6時間で5hPa以上下がると、3時間の変化が小さくても警戒", () => {
    expect(levelOf(-1.2, -5.0, t)).toBe("severe");
    expect(levelOf(-1.2, -4.9, t)).toBe("slight");
    expect(levelOf(0.5, 5.0, t)).toBe("rise");
  });
  it("浮動小数の誤差で段階がずれない(1011.0 − 1012.0 は −1.0)", () => {
    expect(levelOf(1011.0 - 1012.0, null, t)).toBe("slight");
  });
});

describe("1時間ごとの判定と帯", () => {
  const points = series([1015, 1015, 1015, 1015, 1014, 1013, 1012, 1012, 1012, 1012]);
  const judged = judgeHours(points, DEFAULT_THRESHOLDS);
  it("3時間前・6時間前が無い時間は、変化が null", () => {
    expect(judged[2]!.change3h).toBeNull();
    expect(judged[3]!.change3h).toBe(0);
    expect(judged[6]!.change3h).toBe(-3);
    expect(judged[6]!.change6h).toBe(-3);
  });
  it("判定のある時間が続くところを1つの帯にまとめ、いちばん強い段階にする。帯は t−1時〜t時", () => {
    const bands = toBands(judged, points);
    expect(bands.map((b) => [b.level, (b.from - DAY0) / HOUR_MS, (b.to - DAY0) / HOUR_MS, b.change])).toEqual([["severe", 3, 8, -3]]);
  });
  it("下降と上昇は別の帯にする", () => {
    const up = series([1010, 1010, 1010, 1009, 1008, 1010, 1012, 1012]);
    const bands = toBands(judgeHours(up, DEFAULT_THRESHOLDS), up);
    expect(bands.map((b) => [b.level, (b.from - DAY0) / HOUR_MS, (b.to - DAY0) / HOUR_MS])).toEqual([
      ["moderate", 2, 4],
      ["rise", 5, 7],
    ]);
  });
  it("細かい予報と粗い予報の境目をまたぐ変化は計算しない", () => {
    const mixed = [...series([1015, 1015, 1015], 0, "fine"), ...series([1010, 1010, 1010], 3, "coarse")];
    const j = judgeHours(mixed, DEFAULT_THRESHOLDS);
    expect(j[3]!.change3h).toBeNull();
    expect(j[3]!.level).toBe("none");
  });
  it("低い気圧は段階に混ぜず、印にする", () => {
    const j = judgeHours(series([1004.9, 1005]), DEFAULT_THRESHOLDS);
    expect(j.map((x) => x.low)).toEqual([true, false]);
    expect(j.every((x) => x.level === "none")).toBe(true);
  });
  it("粗い予報は、日本時間の6時間ごとに、いちばん強い段階でまとめ、続く区切りは1つにする", () => {
    const coarse = series([1015, 1014, 1013, 1012, 1011, 1010, 1010, 1010, 1010], 0, "coarse");
    const blocks = sixHourBlocks(judgeHours(coarse, DEFAULT_THRESHOLDS));
    expect(blocks.map((b) => [b.level, (b.from - DAY0) / HOUR_MS, (b.to - DAY0) / HOUR_MS])).toEqual([["severe", 0, 12]]);
  });
});

describe("記録したときの気圧と変化量", () => {
  it("時刻の間は直線でつなぎ、3時間前・6時間前と比べる", () => {
    const points = series([1010, 1010, 1010, 1010, 1010, 1010, 1010, 1008, 1006]);
    const s = snapshotAt(points, at(7) + 30 * 60 * 1000);
    expect(s).toEqual({ pressure: 1007, change3h: -3, change6h: -3 });
  });
  it("値が無ければ null", () => {
    expect(snapshotAt([], at(1))).toEqual({ pressure: null, change3h: null, change6h: null });
  });
});

describe("記録からの基準の反映", () => {
  it("反映した値を注意にし、やや注意は半分、警戒は1.5倍", () => {
    const t = effectiveThresholds(DEFAULT_THRESHOLDS, { drop: 1.6, dropFrom: "頭痛", rise: 2, riseFrom: "頭痛" }, true);
    expect([t.dropSlight, t.dropModerate, t.dropSevere, t.rise]).toEqual([0.8, 1.6, 2.4, 2]);
    expect(t.drop6hSevere).toBe(5);
  });
  it("使わない設定なら、共通の基準のまま", () => {
    expect(effectiveThresholds(DEFAULT_THRESHOLDS, { drop: 1.6, dropFrom: null, rise: null, riseFrom: null }, false)).toEqual(DEFAULT_THRESHOLDS);
  });
});

describe("記録からの基準の集計", () => {
  // 100時間のうち、下降が 2hPa 以上の時間が10時間。そのうち5時間で症状が始まり、ほかの90時間では2回
  const hours: ExposureHour[] = Array.from({ length: 100 }, (_, i) => ({
    at: at(i),
    change3h: i < 10 ? -2.2 : -0.2,
    change6h: i < 10 ? -3 : 0,
  }));
  const onsets = [at(0), at(2), at(4), at(6), at(8), at(50), at(70)];
  it("差がはっきり出た最小の値を候補にする", () => {
    const drop3 = learnCandidates(hours, onsets).find((c) => c.kind === "drop3")!;
    expect(drop3.value).toBe(1);
    expect([drop3.exposedHours, drop3.exposedOnsets, drop3.otherHours, drop3.otherOnsets]).toEqual([10, 5, 90, 2]);
  });
  it("変化があった時間に始まった回数が少なければ、候補にしない", () => {
    const rise3 = learnCandidates(hours, onsets).find((c) => c.kind === "rise3")!;
    expect(rise3.value).toBeNull();
  });
  it("差が2倍に届かなければ候補にしない", () => {
    const spread = Array.from({ length: 20 }, (_, i) => at(i * 5));
    const drop3 = learnCandidates(hours, spread).find((c) => c.kind === "drop3")!;
    expect(drop3.value).toBeNull();
  });
});

describe("1日の天気", () => {
  it("雨が日中の半分以上なら雨、晴れとくもりは多いほうに「時々」を添える", () => {
    expect(summarizeDay(Array(12).fill("rain"))).toEqual({ main: "rain", sub: null });
    expect(summarizeDay([...Array(8).fill("clear"), ...Array(4).fill("cloudy")])).toEqual({ main: "clear", sub: "cloudy" });
    expect(summarizeDay([...Array(9).fill("cloudy"), ...Array(3).fill("rain")])).toEqual({ main: "cloudy", sub: "rain" });
    expect(summarizeDay([null])).toBeNull();
  });
  it("日本時間の日ごとに、最高・最低・降水量をまとめる", () => {
    const points = series(Array(30).fill(1010)).map((p, i) => ({ ...p, temperature: i, precipitation: 0.5 }));
    const days = summarizeDays(points);
    expect(days.map((d) => [d.day, d.max, d.min, d.precipitation])).toEqual([
      ["2026-12-01", 23, 0, 12],
      ["2026-12-02", 29, 24, 3],
    ]);
  });
});

describe("Open-Meteo の応答を同じ形に直す", () => {
  it("WMO の天気コードを、天気の種類に直す", () => {
    expect([0, 2, 3, 45, 61, 80, 71, 95, 999].map(weatherKindFromWmo)).toEqual([
      "clear",
      "partly",
      "cloudy",
      "fog",
      "rain",
      "rain",
      "snow",
      "thunder",
      null,
    ]);
  });
  it("MSM のある時間は細かい予報、無い時間は GSM を粗い予報として使う", () => {
    const t0 = DAY0 / 1000;
    const points = parseResponse({
      hourly: {
        time: [t0, t0 + 3600, t0 + 7200],
        pressure_msl_jma_msm: [1012.3, null, null],
        pressure_msl_jma_gsm: [1012, 1011, null],
        temperature_2m_jma_msm: [5, null, null],
        temperature_2m_jma_gsm: [4, 3, null],
        weather_code_jma_msm: [1, null, null],
        weather_code_jma_gsm: [3, 61, null],
        is_day_jma_msm: [0, null, null],
        is_day_jma_gsm: [0, 1, null],
      },
    });
    expect(points).toHaveLength(2);
    expect(points[0]).toMatchObject({ at: DAY0, pressure: 1012.3, temperature: 5, weather: "clear", isDay: false, resolution: "fine" });
    expect(points[1]).toMatchObject({ pressure: 1011, weather: "rain", isDay: true, resolution: "coarse" });
  });
  it("気象庁のモデルは 8変数 × 2モデル(1.6回分)、風速は m/s。降水確率は通常の予報から1変数(1回分)", () => {
    const url = new URL(buildUrl(35.68, 139.77));
    expect(url.searchParams.get("hourly")!.split(",")).toHaveLength(8);
    expect(url.searchParams.get("models")).toBe("jma_msm,jma_gsm");
    expect(url.searchParams.get("wind_speed_unit")).toBe("ms");
    const pop = new URL(buildPopUrl(35.68, 139.77));
    expect(pop.pathname).toBe("/v1/forecast");
    expect(pop.searchParams.get("hourly")).toBe("precipitation_probability");
  });
  it("降水確率の応答を、時刻ごとの表に直す(読めなければ空)", () => {
    const t0 = DAY0 / 1000;
    const pops = parsePop({ hourly: { time: [t0, t0 + 3600], precipitation_probability: [12, null] } });
    expect([...pops.entries()]).toEqual([[DAY0, 12]]);
    expect(parsePop(null).size).toBe(0);
  });
  it("保存用の詰めた形と、元の形を行き来できる(風と降水確率も)", () => {
    const points = series([1010.5, 1011]).map((p, i) => ({ ...p, windSpeed: 2.4, windDirection: 315, precipProbability: i * 30 }));
    expect(unpackPoints(packPoints(points))).toEqual(points);
  });
  it("風と降水確率を足す前に保存した予報も読める(無い値は null)", () => {
    const old = JSON.stringify([[DAY0 / 1000, 1010, 5, "clear", 0, 60, 1, "f"]]);
    expect(unpackPoints(old)[0]).toMatchObject({ pressure: 1010, windSpeed: null, windDirection: null, precipProbability: null });
  });
});

describe("1時間ごとの帯の値(降水確率・風)", () => {
  it("降水確率は 10% 単位にする", () => {
    expect([0, 4, 5, 18, 94, 100, null].map(roundPop)).toEqual([0, 0, 10, 20, 90, 100, null]);
  });
  it("その時間の中で、いちばん高い降水確率", () => {
    const points = series([1010, 1010, 1010]).map((p, i) => ({ ...p, precipProbability: [5, 34, 12][i]! }));
    expect(popBetween(points, at(0), at(3))).toBe(30);
    expect(popBetween(points, at(5), at(6))).toBeNull();
  });
  it("風の向きは16方位(吹いてくる向き)、0m は静穏", () => {
    expect(windName(315, 3)).toBe("北西");
    expect(windName(0, 1.2)).toBe("北");
    expect(windName(202, 2)).toBe("南南西");
    expect(windName(350, 0.4)).toBe("静穏");
    expect(windName(null, null)).toBeNull();
  });
});

describe("気象庁の週間予報", () => {
  it("天気コードを、文と、主の天気・添える天気に直す", () => {
    expect(jmaTelop("101")).toBe("晴時々曇");
    expect(jmaDayWeather("101")).toEqual({ main: "clear", sub: "cloudy" });
    expect(jmaDayWeather("214")).toEqual({ main: "cloudy", sub: "rain" });
    expect(jmaDayWeather("300")).toEqual({ main: "rain", sub: null });
    expect(jmaDayWeather("999")).toBeNull();
    expect(jmaDayWeather("199")).toEqual({ main: "clear", sub: null });
  });
  it("市区町村から、府県と週間予報の区域を決める(政令市の区は市で引く。区域の週間予報が無ければ府県の最初のもの)", () => {
    expect(areaOfMuni("13112")).toEqual({ office: "130000", weekArea: "130010" });
    expect(areaOfMuni("14104")).toEqual({ office: "140000", weekArea: "140000" });
    expect(areaOfMuni("11201")).toEqual({ office: "110000", weekArea: "110000" });
    expect(areaOfMuni("99999")).toBeNull();
  });
  it("府県の予報のファイルから、週間予報の区域ごとに、日付・天気・降水確率・信頼度を取り出す", () => {
    const body = [
      {},
      {
        reportDatetime: "2026-12-03T11:00:00+09:00",
        timeSeries: [
          {
            timeDefines: ["2026-12-03T00:00:00+09:00", "2026-12-04T00:00:00+09:00"],
            areas: [{ area: { name: "埼玉県", code: "110000" }, weatherCodes: ["101", "201"], pops: ["", "30"], reliabilities: ["", "A"] }],
          },
        ],
      },
    ];
    expect(parseWeekly(body)).toEqual({
      "110000": {
        areaName: "埼玉県",
        reportAt: "2026-12-03T11:00:00+09:00",
        days: [
          { day: "2026-12-03", weatherCode: "101", weatherText: "晴時々曇", pop: null, reliability: null },
          { day: "2026-12-04", weatherCode: "201", weatherText: "曇時々晴", pop: 30, reliability: "A" },
        ],
      },
    });
    expect(parseWeekly(null)).toEqual({});
  });
});

describe("地名検索", () => {
  it("国土地理院の結果は、住所を先に、施設名を後に並べ、名前を短くする", () => {
    const results = parseGsi([
      { geometry: { coordinates: [139.64, 35.44] }, properties: { title: "横浜市役所", addressCode: "14100" } },
      { geometry: { coordinates: [139.64, 35.45] }, properties: { title: "神奈川県横浜市", addressCode: "" } },
      { geometry: { coordinates: [2.35, 48.85] }, properties: { title: "海外", addressCode: "" } },
    ]);
    expect(results.map((r) => [r.name, r.address])).toEqual([
      ["横浜市", "神奈川県横浜市"],
      ["横浜市役所", "横浜市役所"],
    ]);
  });
  it("住所から、地点の名前の初期値を作る", () => {
    expect(shortName("東京都世田谷区三軒茶屋")).toBe("三軒茶屋");
    expect(shortName("東京都世田谷区")).toBe("世田谷区");
    expect(shortName("北海道札幌市中央区")).toBe("札幌市中央区");
    expect(shortName("新潟県十日町市")).toBe("十日町市");
    expect(shortName("神奈川県横浜市")).toBe("横浜市");
  });
  it("Open-Meteo の結果は、都道府県などをつなげて住所にする", () => {
    const results = parseOpenMeteo({ results: [{ name: "札幌市", latitude: 43.06, longitude: 141.35, admin1: "北海道", admin2: "札幌市" }] });
    expect(results).toEqual([{ name: "札幌市", address: "北海道札幌市", latitude: 43.06, longitude: 141.35, source: "open-meteo" }]);
  });
});

describe("ホームのカードと毎日の通知", () => {
  // 0時から1時間ごと。11時から14時に 3hPa 下がり(12時 1014、13時 1013、14時 1012)、その後は横ばい
  const pressures = [...Array(12).fill(1015), 1014, 1013, 1012, ...Array(40).fill(1012)];
  const points = series(pressures);
  it("次の注意以上を「次の○○ 時刻〜(変化量)」で出す", () => {
    expect(homeLine("自宅", points, DEFAULT_THRESHOLDS, at(8))).toBe("自宅 1015hPa・次の警戒 今日11時〜(−3.0)");
  });
  it("いまが注意以上なら「いま○○」", () => {
    expect(homeLine("自宅", points, DEFAULT_THRESHOLDS, at(13) + 10 * 60 * 1000)).toBe("自宅 いま警戒(−3.0)");
  });
  it("2日先まで注意以上が無ければ、そう出す", () => {
    expect(homeLine("実家", series(Array(60).fill(1012)), DEFAULT_THRESHOLDS, at(1))).toBe("実家 1012hPa・2日先まで大きな変化なし");
  });
  it("通知は、設定した時刻から24時までと、明日の予報を載せる", () => {
    expect(dailyMessageValues("自宅", points, DEFAULT_THRESHOLDS, at(9) + 5 * 60 * 1000)).toEqual({
      地点: "自宅",
      今日: "今日(9〜24時): 警戒 11〜16時(−3.0hPa)",
      明日: "明日: 大きな変化なし",
      低い気圧: "",
    });
  });
  it("吹き出し: この先の帯と、いちばん強い段階のひとこと", () => {
    // 2026-12-01 は、3パターンのうち2番目(日付ごとに順番に回る)
    expect(todayComment(points, DEFAULT_THRESHOLDS, at(8))).toBe("今日は11〜16時に警戒だよ\n今日はゆっくりいこうね。ﾎﾞｸはソファで見張り番してる🛋️");
  });
  it("吹き出し: 帯が過ぎたあと、帯が無い日、18時以降の明日の予報", () => {
    expect(todayComment(points, DEFAULT_THRESHOLDS, at(17))).toBe(
      "今日の大きな変化は、もう過ぎたよ\nあとはのんびりできそう。ﾎﾞｸはおやつの時間にしよっと🍪",
    );
    const calm = series(Array(60).fill(1012));
    expect(todayComment(calm, DEFAULT_THRESHOLDS, at(9))).toBe("今日は1日、気圧の変化が小さいよ\nいい日になりそう！ﾎﾞｸはモンステラとひなたぼっこ🌱");
    expect(todayComment(calm, DEFAULT_THRESHOLDS, at(19))).toBe(
      "今日は1日、気圧の変化が小さいよ\n明日も大きな変化はなさそうだよ\nいい日になりそう！ﾎﾞｸはモンステラとひなたぼっこ🌱",
    );
    // 次の日は次のパターン(1日の間は同じ文)
    expect(todayComment(calm, DEFAULT_THRESHOLDS, at(24 + 9))).toBe("今日は1日、気圧の変化が小さいよ\n気圧はおとなしいよ。ﾎﾞｸは…忙しいけどね😤");
    expect(todayComment([], DEFAULT_THRESHOLDS, at(9))).toBe("地点を登録してくれたら、ﾎﾞｸが今日の気圧を見張るよ🔭");
  });
  it("吹き出しのひとことは、決まり(赤ちゃん・ハートの絵文字なし、一人称は「ﾎﾞｸ」)を守り、状況ごとに3パターン", () => {
    for (const [situation, lines] of Object.entries(COMMENT_LINES)) {
      expect(lines).toHaveLength(3);
      const problems = messageProblems(situation, { title: "-", bodies: lines }).filter((p) => !p.includes("パターンが"));
      expect(problems).toEqual([]);
    }
  });
  it("帯を区間の中に切り詰める", () => {
    const band = { level: "severe" as const, from: at(22), to: at(26), change: -3, rough: false };
    expect(bandsWithin([band], at(0), at(24)).map((b) => (b.to - DAY0) / HOUR_MS)).toEqual([24]);
  });
  it("日付の言い方", () => {
    expect(dayWord(at(30), at(1))).toBe("明日");
    expect(dayWord(at(80), at(1))).toBe("12/4");
    expect(jstDayStart(at(5))).toBe(DAY0);
  });
  it("変化量の書き方", () => {
    expect([formatChange(-2.44), formatChange(1.25), formatChange(0), formatChange(null)]).toEqual(["−2.4", "+1.3", "±0.0", "—"]);
  });
});

describe("地点と履歴", () => {
  it("履歴と最新の予報をつなぎ、同じ時間は最新の予報を使う", () => {
    const merged = mergePoints(series([1000, 1001], 0), series([1010, 1011], 1));
    expect(merged.map((p) => p.pressure)).toEqual([1000, 1010, 1011]);
  });
  it("それぞれの時間に選んでいた地点(履歴より前は、最初の地点)", () => {
    const log = [
      { at: at(2) + 10 * 60 * 1000, placeId: 1 },
      { at: at(5), placeId: 2 },
    ];
    expect(placeTimeline(log, [at(0), at(2), at(3), at(5), at(6)])).toEqual([1, 1, 1, 2, 2]);
  });
  it("現在地から20km以内で、いちばん近い地点を選ぶ", () => {
    const places = [
      { id: 1, name: "自宅", latitude: 35.68, longitude: 139.77, address: null },
      { id: 2, name: "実家", latitude: 35.45, longitude: 139.64, address: null },
    ];
    expect(nearestPlace(places, 35.46, 139.62)?.name).toBe("実家");
    expect(nearestPlace(places, 34.69, 135.5)).toBeNull();
  });
});
