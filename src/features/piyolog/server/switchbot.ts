/**
 * SwitchBot の温湿度計の読み取り。接続(署名・一覧・エラー)は、ほかの機能と共通で使うので共通部分にある
 * (core/server/switchbot。2026-12-29 に移した)。
 */
import { SwitchBotError, switchBotGet, type SwitchBotCredentials, type SwitchBotDevice } from "../../../core/server/feature-api";

export interface MeterStatus {
  temperature: number;
  humidity: number;
  battery: number | null;
}

/** 温湿度計として読める種類(公式の機器の一覧の名前から) */
export function isMeterType(type: string): boolean {
  return /meter|woiosensor|hub 2|hub 3/i.test(type);
}

/** ハブ本体か */
export function isHubType(type: string): boolean {
  return /^hub/i.test(type);
}

/** ハブを通っているか("000000000000" や空はハブなし) */
export function viaHub(device: SwitchBotDevice): boolean {
  return !!device.hubDeviceId && !/^0+$/.test(device.hubDeviceId);
}

export async function meterStatus(credentials: SwitchBotCredentials, deviceId: string, fetcher: typeof fetch = fetch): Promise<MeterStatus> {
  const body = await switchBotGet<{ temperature?: unknown; humidity?: unknown; battery?: unknown }>(
    credentials,
    `/devices/${encodeURIComponent(deviceId)}/status`,
    fetcher,
  );
  if (typeof body?.temperature !== "number" || typeof body?.humidity !== "number") {
    throw new SwitchBotError("この機器からは室温と湿度を読めませんでした", "not_meter");
  }
  return { temperature: body.temperature, humidity: body.humidity, battery: typeof body.battery === "number" ? body.battery : null };
}
