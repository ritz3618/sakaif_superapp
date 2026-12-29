/** 家電を1つ操作する・電球の状態を読む(SwitchBot)。 */
import { readSwitchBotCredentials, sendSwitchBotCommand, SwitchBotError, switchBotGet } from "../../../core/server/feature-api";
import { buildCommand } from "../shared/commands";
import type { BulbStatus, CommandResult } from "../shared/types";
import { findDevice, saveLast } from "./repo";

/** 画面に出す失敗 */
export class ControlError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 502,
  ) {
    super(message);
  }
}

async function target(db: D1Database, id: number) {
  const found = Number.isInteger(id) ? await findDevice(db, id) : null;
  if (!found) throw new ControlError("その家電が見つかりません。一覧を取り直してください", 404);
  const credentials = await readSwitchBotCredentials(db);
  if (!credentials) throw new ControlError("SwitchBot のトークンが未設定です", 400);
  return { ...found, credentials };
}

function rethrow(error: unknown): never {
  throw error instanceof SwitchBotError ? new ControlError(error.message, 502) : error;
}

export async function sendCommand(db: D1Database, id: number, input: unknown, fetcher?: typeof fetch): Promise<CommandResult> {
  const { device, externalId, credentials } = await target(db, id);
  const built = buildCommand(device, input);
  if (!built) throw new ControlError("この家電では使えない操作です", 400);
  const started = Date.now();
  try {
    await sendSwitchBotCommand(credentials, externalId, built.command, fetcher);
  } catch (error) {
    if (error instanceof SwitchBotError && error.kind === "network") {
      throw new ControlError("SwitchBot から返事がありませんでした。届いていることもあるので、家電が動いたかを見てください", 502);
    }
    rethrow(error);
  }
  const now = new Date();
  await saveLast(db, id, built.label, built.aircon, now);
  return {
    device: { ...device, last: { label: built.label, at: now.toISOString() }, aircon: built.aircon ?? device.aircon },
    ms: now.getTime() - started,
  };
}

export async function readBulb(db: D1Database, id: number, fetcher?: typeof fetch): Promise<BulbStatus> {
  const { device, externalId, credentials } = await target(db, id);
  if (device.kind !== "bulb") throw new ControlError("状態を読めるのは電球だけです", 400);
  const body = await switchBotGet<Record<string, unknown> | null>(credentials, `/devices/${encodeURIComponent(externalId)}/status`, fetcher).catch(rethrow);
  if (typeof body?.power !== "string") throw new ControlError("電球の状態を読めませんでした", 502);
  const number = (v: unknown) => (typeof v === "number" ? v : null);
  return {
    on: body.power.toLowerCase() === "on",
    brightness: number(body.brightness),
    // 色を付けているときは、色温度が 0 で返ることがあるので、範囲の外は「なし」にする
    colorTemperature: (number(body.colorTemperature) ?? 0) >= 2700 ? number(body.colorTemperature) : null,
  };
}
