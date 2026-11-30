/** 地点の距離(画面とテストで使う) */
import type { Place } from "./types";

/** 自動で切り替える距離の上限(10-8) */
export const AUTO_SWITCH_KM = 20;

export function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLon = (lon2 - lon1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(a));
}

/** 現在地から AUTO_SWITCH_KM 以内で、いちばん近い地点(無ければ null) */
export function nearestPlace(places: readonly Place[], lat: number, lon: number): Place | null {
  let best: { place: Place; km: number } | null = null;
  for (const place of places) {
    const km = distanceKm(lat, lon, place.latitude, place.longitude);
    if (!best || km < best.km) best = { place, km };
  }
  return best && best.km <= AUTO_SWITCH_KM ? best.place : null;
}
