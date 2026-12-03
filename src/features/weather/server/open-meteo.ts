/**
 * Open-Meteo(気象庁のモデル)から取得して、HourPoint の形に直す。
 *
 * 公式の情報(2026-11-30 確認、引き継ぎメモ 10-7):
 * - 無料版は非商用だけ。1日1万回・1時間5千回・1分600回未満。Workers からは Cloudflare の利用者ごとに数える。
 * - 変数が10個を超えると、1回を超える回数として数える(気象庁のモデルの取得は 8変数 × 2モデル = 16 で 1.6回、
 *   降水確率の取得が1回。1地点の取り直しで 2.6回。5地点を1時間ごとに取っても1日 約310回)。
 * - データは CC BY 4.0。表示する場所の近くに「Weather data by Open-Meteo.com」のリンクを出す。
 * - MSM(約5km、1時間ごと)は約3日先まで、GSM(約55km、6時間ごとを1時間に補間)は11日先まで。
 *   MSM のある時間は MSM を、無い時間は GSM を使い、HourPoint の resolution で区別する。
 * - 気象庁のモデルには降水確率が無いため、通常の予報(/v1/forecast)の precipitation_probability を別に取る
 *   (約27km の複数のモデルの30通りの予報から出した「1時間に0.1mm 以上降る確率」。2026-12-03 確認、ユーザー決定)。
 *   取れなかったときは、降水確率だけを空にして、ほかの値は使う。
 */
import type { HourPoint, WeatherKind } from "../shared/types";
import { ProviderError, type ForecastProvider } from "./provider";

const ENDPOINT = "https://api.open-meteo.com/v1/jma";
const POP_ENDPOINT = "https://api.open-meteo.com/v1/forecast";
const VARIABLES = [
  "pressure_msl",
  "temperature_2m",
  "weather_code",
  "precipitation",
  "relative_humidity_2m",
  "is_day",
  "wind_speed_10m",
  "wind_direction_10m",
] as const;
const MODELS = ["jma_msm", "jma_gsm"] as const;
/** 過去は2日分、先は今日を含めて8日分(7日目の24時まで) */
const PAST_DAYS = 2;
const FORECAST_DAYS = 8;

/** WMO の天気コード(Open-Meteo の weather_code)を、天気の種類に直す */
export function weatherKindFromWmo(code: number | null | undefined): WeatherKind | null {
  if (code === null || code === undefined || !Number.isFinite(code)) return null;
  if (code === 0 || code === 1) return "clear";
  if (code === 2) return "partly";
  if (code === 3) return "cloudy";
  if (code === 45 || code === 48) return "fog";
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return "rain";
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "snow";
  if (code >= 95 && code <= 99) return "thunder";
  return null;
}

export function buildUrl(latitude: number, longitude: number): string {
  const params = new URLSearchParams({
    latitude: latitude.toFixed(4),
    longitude: longitude.toFixed(4),
    hourly: VARIABLES.join(","),
    models: MODELS.join(","),
    timezone: "GMT",
    timeformat: "unixtime",
    past_days: String(PAST_DAYS),
    forecast_days: String(FORECAST_DAYS),
    wind_speed_unit: "ms",
  });
  return `${ENDPOINT}?${params.toString()}`;
}

export function buildPopUrl(latitude: number, longitude: number): string {
  const params = new URLSearchParams({
    latitude: latitude.toFixed(4),
    longitude: longitude.toFixed(4),
    hourly: "precipitation_probability",
    timezone: "GMT",
    timeformat: "unixtime",
    past_days: String(PAST_DAYS),
    forecast_days: String(FORECAST_DAYS),
  });
  return `${POP_ENDPOINT}?${params.toString()}`;
}

/** 降水確率の応答を、時刻(UTC ミリ秒)→ % の表に直す */
export function parsePop(body: OpenMeteoResponse | null): Map<number, number> {
  const result = new Map<number, number>();
  const times = body?.hourly?.time;
  const values = body?.hourly?.precipitation_probability;
  if (!Array.isArray(times) || !Array.isArray(values)) return result;
  times.forEach((t, i) => {
    const v = values[i];
    if (typeof v === "number" && Number.isFinite(v)) result.set(t * 1000, v);
  });
  return result;
}

type Series = Record<string, (number | null)[] | undefined>;

interface OpenMeteoResponse {
  hourly?: Series & { time?: number[] };
  error?: boolean;
  reason?: string;
}

function value(series: Series, variable: string, model: string, i: number): number | null {
  const v = series[`${variable}_${model}`]?.[i];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** 応答を HourPoint の一覧に直す(テストしやすいように、取得と分けている) */
export function parseResponse(body: OpenMeteoResponse): HourPoint[] {
  const hourly = body.hourly;
  const times = hourly?.time;
  if (!hourly || !Array.isArray(times)) throw new ProviderError("予報の形が想定と違います");
  const points: HourPoint[] = [];
  times.forEach((t, i) => {
    // MSM の気圧があればその時間は MSM、無ければ GSM
    const model = value(hourly, "pressure_msl", "jma_msm", i) !== null ? "jma_msm" : "jma_gsm";
    const pressure = value(hourly, "pressure_msl", model, i);
    if (pressure === null) return;
    const isDay = value(hourly, "is_day", model, i);
    points.push({
      at: t * 1000,
      pressure,
      temperature: value(hourly, "temperature_2m", model, i),
      weather: weatherKindFromWmo(value(hourly, "weather_code", model, i)),
      precipitation: value(hourly, "precipitation", model, i),
      humidity: value(hourly, "relative_humidity_2m", model, i),
      isDay: isDay === null ? null : isDay === 1,
      resolution: model === "jma_msm" ? "fine" : "coarse",
      windSpeed: value(hourly, "wind_speed_10m", model, i),
      windDirection: value(hourly, "wind_direction_10m", model, i),
      precipProbability: null,
    });
  });
  if (points.length === 0) throw new ProviderError("予報に気圧の値がありません");
  return points;
}

export const openMeteoProvider: ForecastProvider = {
  name: "Open-Meteo(気象庁モデル)",
  attribution: { label: "Weather data by Open-Meteo.com", url: "https://open-meteo.com/" },
  async fetchHours(latitude, longitude) {
    const [main, pop] = await Promise.all([getJson(buildUrl(latitude, longitude)), getJson(buildPopUrl(latitude, longitude)).catch(() => null)]);
    const points = parseResponse(main);
    const pops = parsePop(pop);
    for (const p of points) p.precipProbability = pops.get(p.at) ?? null;
    return points;
  },
};

async function getJson(url: string): Promise<OpenMeteoResponse> {
  let response: Response;
  try {
    response = await fetch(url, { headers: { Accept: "application/json" } });
  } catch {
    throw new ProviderError("天気の API に接続できませんでした");
  }
  const body = (await response.json().catch(() => null)) as OpenMeteoResponse | null;
  if (!response.ok || !body || body.error) {
    const reason = body?.reason ? `(${body.reason.slice(0, 120)})` : "";
    throw new ProviderError(`天気の API がエラーを返しました: ${response.status}${reason}`);
  }
  return body;
}
