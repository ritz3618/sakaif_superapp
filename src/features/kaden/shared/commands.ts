/**
 * 画面の操作を、2社の API の命令に直す(純粋な計算)。
 * 命令の名前と値は公式の説明による(2026-12-29 確認):
 * - SwitchBot: github.com/OpenWonderLabs/SwitchBotAPI の devices/lighting/color-bulb.md と devices/others/virtual-infrared-remote-devices.md
 * - Nature: swagger.nature.global/swagger.json の light・tv・aircon_settings
 */
import type { AirconFan, AirconMode, AirconState, KadenDevice, KadenKind, LightExtra, Provider } from "./types";

/** nature は、Nature の側の運転の名前 */
export const AIRCON_MODES: Record<AirconMode, { label: string; code: number; nature: string }> = {
  heat: { label: "暖房", code: 5, nature: "warm" },
  cool: { label: "冷房", code: 2, nature: "cool" },
  dry: { label: "除湿", code: 3, nature: "dry" },
  fan: { label: "送風", code: 4, nature: "blow" },
  auto: { label: "自動", code: 1, nature: "auto" },
};
export const AIRCON_FANS: Record<AirconFan, { label: string; code: number }> = {
  auto: { label: "自動", code: 1 },
  low: { label: "弱", code: 2 },
  medium: { label: "中", code: 3 },
  high: { label: "強", code: 4 },
};
/** 赤外線の照明の、つける・消す以外の操作。画面のボタンの名前と、2社の命令 */
export const LIGHT_EXTRAS: Record<LightExtra, { label: string; switchbot: string | null; nature: string }> = {
  brightnessDown: { label: "暗く", switchbot: "brightnessDown", nature: "bright-down" },
  brightnessUp: { label: "明るく", switchbot: "brightnessUp", nature: "bright-up" },
  colorDown: { label: "色温度 −", switchbot: null, nature: "colortemp-down" },
  colorUp: { label: "色温度 ＋", switchbot: null, nature: "colortemp-up" },
  night: { label: "常夜灯", switchbot: null, nature: "night" },
};
/** まだ一度も送っていないエアコンの、最初の値 */
export const DEFAULT_AIRCON: AirconState = { temperature: 22, mode: "heat", fan: "auto" };
const SWITCHBOT_TEMPS = Array.from({ length: 15 }, (_, i) => 16 + i);

/** Nature のエアコンの、運転ごとの選べる範囲と、今の設定のうち画面で変えないもの */
export interface NatureAircon {
  modes: Record<string, { temp: string[]; vol: string[]; dir: string[] }>;
  unit: string;
  dir: string;
}

/** 命令を作るのに要る、家電の情報 */
export interface CommandTarget {
  provider: Provider;
  kind: KadenKind;
  /** 一覧から取れたボタンの名前(Nature だけ) */
  buttons: readonly string[];
  nature: NatureAircon | null;
}

export type BuiltSend =
  | { via: "switchbot"; command: string; parameter: string | number }
  | { via: "nature"; path: "light" | "tv" | "aircon_settings"; params: Record<string, string> };

export interface BuiltCommand {
  send: BuiltSend;
  /** 「最後の操作」に出す文 */
  label: string;
  /** 電源の操作なら、そのあとの電源。明るさなど、電源を変えないものは null */
  power: "on" | "off" | null;
  /** エアコンのとき、覚えておく設定 */
  aircon: AirconState | null;
}

const NATURE_KINDS: Record<string, KadenKind> = { AC: "aircon", LIGHT: "light", TV: "tv" };

/** 操作できる種類。できなければ null */
export function kindOf(provider: Provider, type: string): KadenKind | null {
  if (provider === "nature") return Object.hasOwn(NATURE_KINDS, type) ? NATURE_KINDS[type]! : null;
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

/** エアコンの運転ごとの、選べる温度(整数だけ) */
export function airconTemps(target: CommandTarget): KadenDevice["temps"] {
  if (target.kind !== "aircon") return null;
  const temps: Partial<Record<AirconMode, number[]>> = {};
  for (const mode of Object.keys(AIRCON_MODES) as AirconMode[]) {
    if (target.provider === "switchbot") {
      temps[mode] = SWITCHBOT_TEMPS;
      continue;
    }
    const range = target.nature?.modes[AIRCON_MODES[mode].nature];
    // 除湿や自動の「-1、0、1」のような目安の値は、温度として出さない
    if (range) temps[mode] = range.temp.filter((t) => /^\d{2}$/.test(t)).map(Number).sort((a, b) => a - b);
  }
  return temps;
}

export function lightExtras(target: CommandTarget): LightExtra[] {
  if (target.kind !== "light") return [];
  return (Object.keys(LIGHT_EXTRAS) as LightExtra[]).filter((key) =>
    target.provider === "switchbot" ? LIGHT_EXTRAS[key].switchbot !== null : target.buttons.includes(LIGHT_EXTRAS[key].nature),
  );
}

/** その運転で選べる、いちばん近い温度。温度を選べない運転なら、そのまま返す(運転を戻したときのため) */
export function nearestTemp(temps: readonly number[] | undefined, temperature: number): number {
  if (!temps || temps.length === 0) return temperature;
  return temps.reduce((best, t) => (Math.abs(t - temperature) < Math.abs(best - temperature) ? t : best));
}

/** 画面で最初に出す設定。その家電で使えない運転・温度は直す */
export function initialAircon(device: Pick<KadenDevice, "aircon" | "temps">): AirconState {
  const wanted = device.aircon ?? DEFAULT_AIRCON;
  const modes = Object.keys(device.temps ?? {}) as AirconMode[];
  const mode = modes.length === 0 || modes.includes(wanted.mode) ? wanted.mode : modes[0]!;
  return { ...wanted, mode, temperature: nearestTemp(device.temps?.[mode], wanted.temperature) };
}

export function airconLabel(state: AirconState, temps: KadenDevice["temps"]): string {
  const { label } = AIRCON_MODES[state.mode];
  return temps?.[state.mode]?.length === 0 ? label : `${label} ${state.temperature}℃`;
}

/** Nature の風量の値から、自動・弱・中・強に当たるものを選ぶ */
function natureVolume(vol: readonly string[], fan: AirconFan): string {
  // 公式の定義では、空の値が自動
  if (fan === "auto") return vol.includes("auto") ? "auto" : "";
  const levels = vol.filter((v) => /^\d+$/.test(v)).sort((a, b) => Number(a) - Number(b));
  if (levels.length === 0) return vol.includes("auto") ? "auto" : (vol[0] ?? "");
  const at = { low: 0, medium: Math.floor((levels.length - 1) / 2), high: levels.length - 1 }[fan];
  return levels[at]!;
}

const between = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;

function buildAircon(target: CommandTarget, c: Record<string, unknown>): BuiltCommand | null {
  if (typeof c.power !== "boolean" || !between(c.temperature, 10, 40)) return null;
  const mode = Object.hasOwn(AIRCON_MODES, String(c.mode)) ? (c.mode as AirconMode) : null;
  const fan = Object.hasOwn(AIRCON_FANS, String(c.fan)) ? (c.fan as AirconFan) : null;
  const temps = airconTemps(target);
  const range = mode && temps?.[mode];
  if (!mode || !fan || !range || (range.length > 0 && !range.includes(c.temperature))) return null;
  const aircon: AirconState = { temperature: c.temperature, mode, fan };
  const done = (send: BuiltSend): BuiltCommand => ({
    send,
    label: c.power ? airconLabel(aircon, temps) : "止める",
    power: c.power ? "on" : "off",
    aircon,
  });
  if (target.provider === "switchbot") {
    return done({
      via: "switchbot",
      command: "setAll",
      parameter: [aircon.temperature, AIRCON_MODES[mode].code, AIRCON_FANS[fan].code, c.power ? "on" : "off"].join(","),
    });
  }
  const name = AIRCON_MODES[mode].nature;
  const { temp, vol, dir } = target.nature!.modes[name]!;
  return done({
    via: "nature",
    path: "aircon_settings",
    params: {
      temperature: range.length > 0 ? String(aircon.temperature) : temp.includes("0") ? "0" : (temp[0] ?? ""),
      temperature_unit: target.nature!.unit,
      operation_mode: name,
      air_volume: natureVolume(vol, fan),
      // 風向きは画面で変えないので、今の設定のまま送る(その運転で使えなければ自動)
      air_direction: dir.includes(target.nature!.dir) ? target.nature!.dir : dir.includes("auto") ? "auto" : "",
      button: c.power ? "" : "power-off",
    },
  });
}

/** 画面から届いた操作(中身は信用しない)を調べて、命令にする。その家電で使えない操作や、範囲の外の値なら null */
export function buildCommand(target: CommandTarget, input: unknown): BuiltCommand | null {
  if (typeof input !== "object" || input === null) return null;
  const c = input as Record<string, unknown>;
  const { provider, kind, buttons } = target;
  const make = (send: BuiltSend, label: string, power: BuiltCommand["power"] = null): BuiltCommand => ({ send, label, power, aircon: null });
  const switchbot = (command: string, parameter: string | number = "default"): BuiltSend => ({ via: "switchbot", command, parameter });
  const nature = (path: "light" | "tv", button: string): BuiltSend | null =>
    buttons.includes(button) ? { via: "nature", path, params: { button } } : null;

  if (c.action === "aircon") return kind === "aircon" ? buildAircon(target, c) : null;
  if (c.action === "power") {
    const send = kind !== "tv" ? null : provider === "switchbot" ? switchbot("turnOn") : nature("tv", "power");
    return send && make(send, "電源");
  }
  if (c.action === "on" || c.action === "off") {
    if (kind !== "bulb" && kind !== "light") return null;
    const on = c.action === "on";
    const send = provider === "switchbot" ? switchbot(on ? "turnOn" : "turnOff") : nature("light", c.action);
    return send && make(send, on ? "つける" : "消す", c.action);
  }
  if (c.action === "brightness") {
    return kind === "bulb" && between(c.value, 1, 100) ? make(switchbot("setBrightness", c.value), `明るさ ${c.value}%`) : null;
  }
  if (c.action === "colorTemperature") {
    return kind === "bulb" && between(c.value, 2700, 6500) ? make(switchbot("setColorTemperature", c.value), `色温度 ${c.value}K`) : null;
  }
  const extra = lightExtras(target).find((key) => key === c.action);
  if (!extra) return null;
  const { label, switchbot: command, nature: button } = LIGHT_EXTRAS[extra];
  const send = provider === "switchbot" ? command && switchbot(command) : nature("light", button);
  return send ? make(send, label) : null;
}
