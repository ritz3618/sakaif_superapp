/**
 * 画面の操作を、SwitchBot の命令に直す(純粋な計算)。
 * 命令の名前と値は公式の説明による(2026-12-29 確認):
 * github.com/OpenWonderLabs/SwitchBotAPI の devices/lighting/color-bulb.md と devices/others/virtual-infrared-remote-devices.md
 */
import type { AirconFan, AirconMode, AirconState, KadenKind } from "./types";

export const AIRCON_MODES: Record<AirconMode, { label: string; code: number }> = {
  heat: { label: "暖房", code: 5 },
  cool: { label: "冷房", code: 2 },
  dry: { label: "除湿", code: 3 },
  fan: { label: "送風", code: 4 },
  auto: { label: "自動", code: 1 },
};
export const AIRCON_FANS: Record<AirconFan, { label: string; code: number }> = {
  auto: { label: "自動", code: 1 },
  low: { label: "弱", code: 2 },
  medium: { label: "中", code: 3 },
  high: { label: "強", code: 4 },
};
export const TEMPERATURE = { min: 16, max: 30 };
/** まだ一度も送っていないエアコンの、最初の値 */
export const DEFAULT_AIRCON: AirconState = { temperature: 22, mode: "heat", fan: "auto" };
const MAX_BUTTON_NAME = 50;

export function isDiy(type: string): boolean {
  return /^DIY\b/i.test(type);
}

/** 操作できる種類。Nature は、試す版ではまだ操作しない */
export function kindOf(provider: string, type: string): KadenKind {
  if (provider !== "switchbot") return null;
  switch (type.replace(/^DIY /i, "")) {
    case "Color Bulb":
      return "bulb";
    case "Air Conditioner":
      return "aircon";
    case "Light":
      return "light";
    case "TV":
      return "tv";
    default:
      return null;
  }
}

export interface BuiltCommand {
  command: { command: string; parameter: string | number; commandType: "command" | "customize" };
  /** 「最後の操作」に出す文 */
  label: string;
  /** エアコンのとき、覚えておく設定 */
  aircon: AirconState | null;
}

const between = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;

/** 画面から届いた操作(中身は信用しない)を調べて、命令にする。その家電で使えない操作や、範囲の外の値なら null */
export function buildCommand(device: { kind: KadenKind; diy: boolean }, input: unknown): BuiltCommand | null {
  if (typeof input !== "object" || input === null) return null;
  const c = input as Record<string, unknown>;
  const { kind, diy } = device;
  const plain = (command: string, label: string, parameter: string | number = "default"): BuiltCommand => ({
    command: { command, parameter, commandType: "command" },
    label,
    aircon: null,
  });
  switch (c.action) {
    case "on":
    case "off": {
      // エアコンは、設定をまとめて送る "aircon" だけを使う
      if (kind === null || kind === "aircon") return null;
      const on = c.action === "on";
      // テレビの電源は、オンとオフが同じボタンのことが多いので、「つける」とは言い切らない
      if (kind === "tv") return plain(on ? "turnOn" : "turnOff", on ? "電源(オンの命令)" : "電源(オフの命令)");
      return plain(on ? "turnOn" : "turnOff", on ? "つける" : "消す");
    }
    case "brightness":
      return kind === "bulb" && between(c.value, 1, 100) ? plain("setBrightness", `明るさ ${c.value}%`, c.value) : null;
    case "colorTemperature":
      return kind === "bulb" && between(c.value, 2700, 6500) ? plain("setColorTemperature", `色温度 ${c.value}K`, c.value) : null;
    case "brightnessUp":
      return kind === "light" ? plain("brightnessUp", "明るく") : null;
    case "brightnessDown":
      return kind === "light" ? plain("brightnessDown", "暗く") : null;
    case "aircon": {
      if (kind !== "aircon" || typeof c.power !== "boolean") return null;
      if (!between(c.temperature, TEMPERATURE.min, TEMPERATURE.max)) return null;
      const { temperature } = c;
      const mode = Object.hasOwn(AIRCON_MODES, String(c.mode)) ? (c.mode as AirconMode) : null;
      const fan = Object.hasOwn(AIRCON_FANS, String(c.fan)) ? (c.fan as AirconFan) : null;
      if (!mode || !fan) return null;
      const value = [temperature, AIRCON_MODES[mode].code, AIRCON_FANS[fan].code, c.power ? "on" : "off"].join(",");
      return { ...plain("setAll", c.power ? `${AIRCON_MODES[mode].label} ${temperature}℃` : "止める", value), aircon: { temperature, mode, fan } };
    }
    case "button": {
      const name = typeof c.name === "string" ? c.name.trim() : "";
      if (!diy || name === "" || name.length > MAX_BUTTON_NAME) return null;
      return { command: { command: name, parameter: "default", commandType: "customize" }, label: `ボタン「${name}」`, aircon: null };
    }
    default:
      return null;
  }
}
