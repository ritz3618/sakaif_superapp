/**
 * 音で知らせる試作(2026-12-15)の、音のファイルを作る部分のテスト。
 */
import { describe, expect, it } from "vitest";
import { buildTimerWav } from "../src/core/web/settings/audio-timer";

describe("音のタイマーの WAV", () => {
  it("無音のあとに、指定した秒数の時刻から音が鳴る", () => {
    const rate = 8000;
    const wav = buildTimerWav(3, rate, 1);
    const view = new DataView(wav.buffer);
    expect(String.fromCharCode(...wav.slice(0, 4))).toBe("RIFF");
    expect(String.fromCharCode(...wav.slice(8, 12))).toBe("WAVE");
    expect(view.getUint32(24, true)).toBe(rate);
    expect(view.getUint32(40, true)).toBe(4 * rate);
    expect(wav.length).toBe(44 + 4 * rate);
    const data = wav.slice(44);
    // 3秒までは無音(128)
    expect(data.slice(0, 3 * rate).every((v) => v === 128)).toBe(true);
    // 3秒からの0.2秒に音がある
    expect(data.slice(3 * rate, 3 * rate + 0.2 * rate).some((v) => Math.abs(v - 128) > 50)).toBe(true);
  });

  it("240秒でも 2MB に収まる", () => {
    expect(buildTimerWav(240).length).toBeLessThan(2 * 1024 * 1024);
  });
});
