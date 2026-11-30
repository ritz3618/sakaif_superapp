/**
 * 天気の取得部分の形。ほかの API に差し替えるときは、この形のものを新しく作り、
 * active-provider.ts の ACTIVE_PROVIDER を差し替えるだけでよい(判定・保存・画面は HourPoint の形だけを見る)。
 */
import type { HourPoint } from "../shared/types";

export interface ForecastProvider {
  /** 表示用の名前と、出典の表示(利用条件で、表示する場所の近くに出すことが求められているもの) */
  name: string;
  attribution: { label: string; url: string };
  /** 地点の、過去2日から先7日までの1時間ごとの値を取る(時刻の順) */
  fetchHours(latitude: number, longitude: number): Promise<HourPoint[]>;
}

export class ProviderError extends Error {}
