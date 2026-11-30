/** いま使っている天気の取得部分(差し替えるときは、ここだけを変える) */
import { openMeteoProvider } from "./open-meteo";
import type { ForecastProvider } from "./provider";

export const ACTIVE_PROVIDER: ForecastProvider = openMeteoProvider;
