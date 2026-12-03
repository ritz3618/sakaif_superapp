/**
 * 気象庁が発表する週間予報(天気・降水確率・信頼度)を読む(2026-12-03 ユーザー決定。引き継ぎメモ 10-15)。
 *
 * - 気象庁の天気予報のページが読んでいるデータファイル(https://www.jma.go.jp/bosai/forecast/data/forecast/<府県>.json)を読む。
 *   ログインもキーも要らないが、API として公開・説明されたものではなく、気象庁は「予告なしに内容を変更・削除、URL を変更する
 *   場合がある」としている。読めないときは、画面は Open-Meteo の値に切り替える。
 * - 利用条件は気象庁ホームページの利用規約(公共データ利用規約 第1.0版)。画面に「出典: 気象庁ホームページ」と、加工したことを書く。
 * - 週間予報は府県ごと(東京都など一部は区域ごと)の値。地点は、国土地理院の逆ジオコーダーで市区町村コードを引き、
 *   気象庁の区域の表と週間予報の区域の表(jma-areas.ts に写したもの)で、府県と週間予報の区域に結び付ける。
 */
import type { JmaWeek, JmaWeekDay } from "../shared/types";
import { jmaTelop } from "../shared/jma-telops";
import { CLASS10_OFFICE, class10OfMuni, weekAreasOf } from "./jma-areas";

const BASE = "https://www.jma.go.jp/bosai";
const GSI_REVERSE = "https://mreversegeocoder.gsi.go.jp/reverse-geocoder/LonLatToAddress";

async function getJson(url: string): Promise<unknown> {
  const where = new URL(url);
  let response: Response;
  try {
    response = await fetch(url, { headers: { Accept: "application/json" } });
  } catch (error) {
    throw new Error(`${where.hostname}${where.pathname} に接続できませんでした(${error instanceof Error ? error.message : String(error)})`);
  }
  if (!response.ok) throw new Error(`${where.hostname}${where.pathname} が ${response.status} を返しました`);
  return response.json();
}

export interface JmaArea {
  /** 府県の予報区のコード(例: 110000) */
  office: string;
  /** 週間予報の区域のコード(例: 110000、東京都の島しょ部などは別) */
  weekArea: string;
}

/**
 * 市区町村コード(5桁)から、府県と週間予報の区域を決める(jma-areas.ts の表から引く)。
 * 政令市の区(例: 横浜市中区 14104)は表に無いので、市(14100)で引き直す。
 */
export function areaOfMuni(muni: string): JmaArea | null {
  const class10 = class10OfMuni(muni) ?? class10OfMuni(`${muni.slice(0, 4)}0`);
  const office = class10 ? CLASS10_OFFICE[class10] : undefined;
  if (!class10 || !office) return null;
  const weeks = weekAreasOf(office);
  // その区域(一次細分区域)の週間予報があればそれを、無ければ府県の最初の週間予報を使う
  const week = weeks.find(([srf]) => srf === class10)?.[1] ?? weeks[0]?.[1] ?? office;
  return { office, weekArea: week };
}

/** 地点(緯度経度)を、気象庁の府県と週間予報の区域に結び付ける。分からなければ null */
export async function resolveJmaArea(latitude: number, longitude: number): Promise<JmaArea | null> {
  const params = new URLSearchParams({ lat: latitude.toFixed(6), lon: longitude.toFixed(6) });
  const reverse = (await getJson(`${GSI_REVERSE}?${params}`)) as { results?: { muniCd?: string } } | null;
  const muni = reverse?.results?.muniCd?.trim();
  if (!muni || !/^\d{4,5}$/.test(muni)) return null;
  return areaOfMuni(muni.padStart(5, "0"));
}

interface ForecastFile {
  reportDatetime?: string;
  timeSeries?: {
    timeDefines?: string[];
    areas?: { area?: { name?: string; code?: string }; weatherCodes?: string[]; pops?: string[]; reliabilities?: string[] }[];
  }[];
}

function numberOrNull(value: string | undefined): number | null {
  if (value === undefined || value.trim() === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** 府県の予報のファイルから、週間予報を区域ごとに取り出す(区域のコード → 週間予報) */
export function parseWeekly(body: unknown): Record<string, JmaWeek> {
  const files = Array.isArray(body) ? (body as ForecastFile[]) : [];
  const weekly = files[1];
  const series = weekly?.timeSeries?.[0];
  const times = series?.timeDefines ?? [];
  const result: Record<string, JmaWeek> = {};
  for (const area of series?.areas ?? []) {
    const code = area.area?.code;
    if (!code) continue;
    const days: JmaWeekDay[] = times.map((t, i) => {
      const weatherCode = area.weatherCodes?.[i]?.trim() || null;
      return {
        day: t.slice(0, 10),
        weatherCode,
        weatherText: jmaTelop(weatherCode),
        pop: numberOrNull(area.pops?.[i]),
        reliability: area.reliabilities?.[i]?.trim() || null,
      };
    });
    result[code] = { areaName: area.area?.name ?? "", reportAt: weekly?.reportDatetime ?? "", days };
  }
  return result;
}

/** 府県の週間予報を読む */
export async function fetchWeekly(office: string): Promise<Record<string, JmaWeek>> {
  if (!/^\d{6}$/.test(office)) throw new Error("府県のコードが正しくありません");
  const parsed = parseWeekly(await getJson(`${BASE}/forecast/data/forecast/${office}.json`));
  if (Object.keys(parsed).length === 0) throw new Error("週間予報の形が想定と違います");
  return parsed;
}
