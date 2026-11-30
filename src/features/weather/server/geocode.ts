/**
 * 地名検索と、現在地の地名(2026-11-30 の確認、引き継ぎメモ 10-7・10-9)。
 *
 * - 地名検索は国土地理院の住所検索を主にし、失敗したときや0件のときは Open-Meteo の地名検索を使う。
 *   Open-Meteo の地名検索は、日本語では区や市が出ないことが多い(「世田谷区」が0件など)ため、補助にとどめる。
 * - 国土地理院は「主に地理院地図からの利用を想定」「長期の提供は保証しない」「予告なく変更する場合がある」としている
 *   (gsi-cyberjapan/gsimaps issue #29)。使うのは地点を登録するときだけなので、止まっても影響は登録の操作に限られる。
 * - 郵便番号での検索は、どちらも対応していないため作らない(2026-12-01 ユーザー決定)。
 */

export interface PlaceCandidate {
  name: string;
  /** 都道府県・市区町村など(表示用) */
  address: string;
  latitude: number;
  longitude: number;
  source: "gsi" | "open-meteo";
}

const GSI_SEARCH = "https://msearch.gsi.go.jp/address-search/AddressSearch";
const GSI_REVERSE = "https://mreversegeocoder.gsi.go.jp/reverse-geocoder/LonLatToAddress";
const OPEN_METEO_SEARCH = "https://geocoding-api.open-meteo.com/v1/search";
const MAX_RESULTS = 10;
const PREFECTURE = /^(北海道|東京都|京都府|大阪府|.{2,3}県)/;

/** 日本のおおよその範囲(海外の地点を除く) */
function inJapan(lat: number, lon: number): boolean {
  return lat >= 20 && lat <= 46.5 && lon >= 122 && lon <= 154.5;
}

interface GsiFeature {
  geometry?: { coordinates?: [number, number] };
  properties?: { title?: string; addressCode?: string };
}

/**
 * 国土地理院の結果を候補に直す。住所(都道府県から始まるもの)を先に、施設名などを後に並べる。
 * 住所の結果は addressCode が空で、title が「東京都世田谷区」のような形になっている。
 */
export function parseGsi(body: unknown): PlaceCandidate[] {
  if (!Array.isArray(body)) return [];
  const results: PlaceCandidate[] = [];
  for (const item of body as GsiFeature[]) {
    const [lon, lat] = item.geometry?.coordinates ?? [];
    const title = item.properties?.title?.trim();
    if (typeof lat !== "number" || typeof lon !== "number" || !title || !inJapan(lat, lon)) continue;
    results.push({ name: isAddress(title) ? shortName(title) : title, address: title, latitude: lat, longitude: lon, source: "gsi" });
  }
  return [...results.filter((c) => isAddress(c.address)), ...results.filter((c) => !isAddress(c.address))].slice(0, MAX_RESULTS);
}

/** 都道府県から始まる住所か(施設名などではないか) */
function isAddress(title: string): boolean {
  return PREFECTURE.test(title);
}

/** 「東京都世田谷区三軒茶屋」→「三軒茶屋」のように、地点の名前の初期値を短くする */
export function shortName(address: string): string {
  const withoutPref = address.replace(PREFECTURE, "");
  const parts = withoutPref.match(/^(.+?[市区町村])(.+)?$/);
  // 「十日町市」のように名前の途中に「町」があると区切りを誤るので、残りが1文字なら区切らない
  if (!parts || (parts[2] !== undefined && parts[2].length < 2)) return withoutPref || address;
  // 「札幌市中央区」のような政令市の区は、区までを名前にする
  const ward = parts[2]?.match(/^(.+?区)$/);
  if (ward) return `${parts[1]}${ward[1]}`;
  return parts[2] ?? parts[1]!;
}

interface OpenMeteoPlace {
  name?: string;
  latitude?: number;
  longitude?: number;
  admin1?: string;
  admin2?: string;
  admin3?: string;
  country_code?: string;
}

export function parseOpenMeteo(body: unknown): PlaceCandidate[] {
  const list = (body as { results?: OpenMeteoPlace[] } | null)?.results;
  if (!Array.isArray(list)) return [];
  return list
    .filter((p) => typeof p.latitude === "number" && typeof p.longitude === "number" && p.name && inJapan(p.latitude, p.longitude))
    .slice(0, MAX_RESULTS)
    .map((p) => ({
      name: p.name!,
      address: [p.admin1, p.admin2, p.admin3, p.name].filter((x) => x && x.trim()).filter((x, i, a) => a.indexOf(x) === i).join(""),
      latitude: p.latitude!,
      longitude: p.longitude!,
      source: "open-meteo" as const,
    }));
}

async function getJson(url: string): Promise<unknown> {
  const response = await fetch(url, { headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error(`検索に失敗しました(${response.status})`);
  return response.json();
}

export async function searchPlaces(query: string): Promise<PlaceCandidate[]> {
  const q = query.trim().slice(0, 60);
  if (!q) return [];
  try {
    const found = parseGsi(await getJson(`${GSI_SEARCH}?${new URLSearchParams({ q })}`));
    if (found.length > 0) return found;
  } catch (error) {
    console.warn("[weather] 国土地理院の住所検索に失敗しました", error);
  }
  const params = new URLSearchParams({ name: q, count: String(MAX_RESULTS), language: "ja", countryCode: "JP", format: "json" });
  return parseOpenMeteo(await getJson(`${OPEN_METEO_SEARCH}?${params}`));
}

/** 現在地の地名(町名・丁目まで)。分からなければ null */
export async function reverseGeocode(latitude: number, longitude: number): Promise<string | null> {
  try {
    const params = new URLSearchParams({ lat: latitude.toFixed(6), lon: longitude.toFixed(6) });
    const body = (await getJson(`${GSI_REVERSE}?${params}`)) as { results?: { lv01Nm?: string } } | null;
    const name = body?.results?.lv01Nm?.trim();
    return name && name !== "−" ? name : null;
  } catch {
    return null;
  }
}
