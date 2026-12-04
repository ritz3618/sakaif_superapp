/**
 * ウィジェットの見た目の確認とテストに使う、架空の値(実際の個人のデータではない)。
 * 各機能の本物の計算(育児ログ・さぶーるの widget の値)から、/api/widget/data と同じ形を組み立てる。
 */
import type { WidgetResponse } from "../../src/core/shared/widget";
import { OPEN_TEMPLATES } from "../../src/core/shared/widget";
import { piyologWidget } from "../../src/features/piyolog/server/widget";
import { DEFAULT_THRESHOLDS, HOUR_MS } from "../../src/features/weather/shared/judge";
import type { HourPoint } from "../../src/features/weather/shared/types";
import { weatherWidget } from "../../src/features/weather/shared/widget-values";

const MINUTE = 60 * 1000;

export type SampleScene = "calm" | "feeding" | "pressure";

/** 場面ごとの架空の値。now は日本時間 2026-12-01 の 12:00(calm・feeding)か 18:00(pressure) */
export function sampleResponse(scene: SampleScene): { now: number; data: WidgetResponse } {
  const now = Date.parse(scene === "pressure" ? "2026-12-01T09:00:00Z" : "2026-12-01T03:00:00Z");
  const hour0 = Math.floor(now / HOUR_MS) * HOUR_MS;
  // 気圧: 今から2時間後から下がる(pressure)か、ずっと穏やか(それ以外)。72時間分
  const dropAt = scene === "pressure" ? 2 : 1000;
  const points: HourPoint[] = Array.from({ length: 80 }, (_, i) => {
    const h = i - 6;
    const base = 1016 + Math.sin(h / 5) * 0.8;
    const drop = Math.min(Math.max(h - dropAt, 0), 4) * 1.1;
    const at = hour0 + h * HOUR_MS;
    const jstHour = new Date(at + 9 * HOUR_MS).getUTCHours();
    const kinds = ["clear", "partly", "cloudy", "rain"] as const;
    return { at, pressure: base - drop, temperature: 8 + Math.round(6 * Math.sin(((jstHour - 8) / 24) * 2 * Math.PI)), weather: kinds[Math.floor((h + 30) / 7) % 4]!, precipitation: 0, humidity: 50, isDay: jstHour >= 6 && jstHour < 17, resolution: "fine", precipProbability: Math.abs(h * 17) % 70 };
  });
  const piyolog = piyologWidget(
    {
      babyName: "テスト",
      birthDate: "2026-10-18",
      feeding: { at: now - (scene === "feeding" ? 170 : 70) * MINUTE, value: 120, unit: "ml" },
      diaper: { at: now - 45 * MINUTE },
      sleep: { at: now - 50 * MINUTE, type: scene === "feeding" ? "Sleep" : "WakeUp" },
      feedingIntervalMinutes: 180,
      diaperIntervalMinutes: 180,
      activityLimitMinutes: 90,
      today: { feedingCount: 6, feedingMl: 640, feedingMlCount: 6, sleepMinutes: 340, peeCount: 5, poopCount: 2, awakeMinutes: 380 },
      room: scene === "feeding" ? [{ metric: "temperature", at: now - 5 * MINUTE, value: 19.2 }] : [],
      roomThresholds: { temperatureLow: 20, temperatureHigh: 26, humidityLow: 40, humidityHigh: 60 },
    },
    now,
  );
  const weather = weatherWidget(points, DEFAULT_THRESHOLDS, now, "自宅")!;
  const order: Record<string, number> = { feeding: 10, awake: 15, diaper: 20, pressure: 30 };
  const items = [
    ...piyolog.items!.map((i) => ({ ...i, id: `piyolog.${i.key}`, path: "/piyolog/", lock: i.key !== "awake" })),
    ...weather.items!.map((i) => ({ ...i, id: `weather.${i.key}`, path: "/weather/", lock: true })),
  ].sort((a, b) => order[a.key]! - order[b.key]!);
  return {
    now,
    data: {
      v: 1,
      now: new Date(now).toISOString(),
      headline: piyolog.headline ?? [],
      items,
      charts: weather.charts!.map((c) => ({ ...c, id: `weather.${c.key}`, label: "気圧", path: "/weather/" })),
      forecasts: (weather.forecasts ?? []).map((f) => ({ ...f, id: `weather.${f.key}`, path: `/weather/${f.subPath ?? ""}` })),
      alerts: piyolog.alerts!.map((text) => ({ text, path: "/piyolog/" })),
      line: weather.lines![0]!.text,
      character: { version: 1 },
      unread: scene === "feeding" ? 2 : 0,
      open: { template: OPEN_TEMPLATES.webapp, host: "sabu6.example.invalid", shortcutName: "SABU6を開く" },
      images: scene === "calm" ? [{ id: 1 }, { id: 2 }] : [],
      // 注意が無いときのさぶろーは、calm の場面だけで出す(ほかの場面は、項目の並びを確かめるため)
      idleCharacter: scene === "calm",
      overlay: "headline",
      buttons: [
        { icon: "💧", label: "おしっこ", shortcut: "おしっこを記録" },
        { icon: "💩", label: "うんち", shortcut: "うんちを記録" },
      ],
      links: [{ id: "piyolog", label: "ぴよログ", url: "https://www.piyolog.com/app/piyolog/link/", icon: { version: 1 } }],
    },
  };
}
