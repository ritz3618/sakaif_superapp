/** 家電の操作(1台でも、まとめてでも)と、電球の状態の読み取り。 */
import { readSwitchBotCredentials, sendSwitchBotCommand, SwitchBotError, switchBotGet, type SwitchBotCredentials } from "../../../core/server/feature-api";
import { buildCommand, type BuiltCommand } from "../shared/commands";
import { roomViews } from "../shared/rooms";
import type { BulbStatus, BulbStatuses, SendResponse, SendResult } from "../shared/types";
import { sendNature } from "./nature";
import { listRooms, listStored, saveSent, type StoredDevice } from "./repo";

/** 画面に出す失敗 */
export class ControlError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404,
  ) {
    super(message);
  }
}

/** 1回に送れる数(Workers の、1回の処理で外に出せる通信の数に収める) */
const MAX_ITEMS = 30;
/**
 * 赤外線の照明は、ついているときに「つける」を受けると色が変わることがある(2026-12-29 実機)。
 * この時間のうちに「つける」を送っていたら、画面で確かめてから送る。本物のリモコンで消すこともあるので、時間で忘れる。
 */
const REPEAT_GUARD_MS = 12 * 60 * 60 * 1000;

interface Access {
  credentials: SwitchBotCredentials | null;
  natureToken: string | null;
}

const NO_ANSWER = "返事がありませんでした。届いていることもあるので、家電を見て確かめてください";

/** 1台に送る。送れなければ、画面に出す文を返す。返事が無くても、自動では送り直さない */
async function sendOne({ externalId }: StoredDevice, { send }: BuiltCommand, access: Access, fetcher?: typeof fetch): Promise<string | null> {
  if (send.via === "nature") {
    if (!access.natureToken) return "Nature のトークンが未設定です";
    return sendNature(access.natureToken, externalId, send.path, send.params, fetcher);
  }
  if (!access.credentials) return "SwitchBot のトークンが未設定です";
  try {
    await sendSwitchBotCommand(access.credentials, externalId, { command: send.command, parameter: send.parameter, commandType: "command" }, fetcher);
    return null;
  } catch (error) {
    if (!(error instanceof SwitchBotError)) throw error;
    return error.kind === "network" ? `SwitchBot から${NO_ANSWER}` : error.message;
  }
}

/** 画面から届いた操作を、1台ずつ順に送る。途中の1台が失敗しても、残りは送る */
export async function sendAll(db: D1Database, natureToken: string | null, input: unknown, fetcher?: typeof fetch): Promise<SendResponse> {
  const { items, repeat } = (typeof input === "object" && input !== null ? input : {}) as { items?: unknown; repeat?: unknown };
  if (!Array.isArray(items) || items.length === 0 || items.length > MAX_ITEMS) throw new ControlError("操作が正しくありません", 400);
  const [stored, credentials] = await Promise.all([listStored(db), readSwitchBotCredentials(db)]);
  // 先に全部を調べ、1つでもおかしければ、何も送らない
  const seen = new Set<number>();
  const plans = items.map((raw: unknown) => {
    const { id, command } = (typeof raw === "object" && raw !== null ? raw : {}) as { id?: unknown; command?: unknown };
    const target = stored.find((d) => d.device.id === id);
    if (!target) throw new ControlError("家電が見つかりません。画面を開き直してください", 404);
    if (seen.has(target.device.id)) throw new ControlError("同じ家電が2回入っています", 400);
    seen.add(target.device.id);
    const built = buildCommand(target.target, command);
    if (!built) throw new ControlError(`「${target.device.name}」では使えない操作です。設定で家電の一覧を取り直してください`, 400);
    return { target, built };
  });

  const started = Date.now();
  const results: SendResult[] = [];
  const sent: { id: number; built: BuiltCommand; at: Date }[] = [];
  try {
    for (const { target, built } of plans) {
      const { id, kind, last } = target.device;
      const lit = kind === "light" && target.power === "on" && last !== null && Date.now() - Date.parse(last.at) < REPEAT_GUARD_MS;
      if (repeat !== true && built.power === "on" && lit) {
        results.push({ id, status: "skipped" });
        continue;
      }
      const message = await sendOne(target, built, { credentials, natureToken }, fetcher);
      if (message === null) sent.push({ id, built, at: new Date() });
      results.push(message === null ? { id, status: "sent" } : { id, status: "failed", message });
    }
  } finally {
    await saveSent(db, sent);
  }
  const ms = Date.now() - started;
  return { results, devices: (await listStored(db)).map((d) => d.device), ms };
}

/** 画面に出す電球の状態を、まとめて読む(グループは代表だけ)。読めなかったものは null */
export async function readBulbs(db: D1Database, fetcher?: typeof fetch): Promise<BulbStatuses> {
  const [rooms, stored, credentials] = await Promise.all([listRooms(db), listStored(db), readSwitchBotCredentials(db)]);
  const shown = new Set(roomViews(rooms, stored.map((d) => d.device)).flatMap((v) => v.units.map((u) => u.device.id)));
  const bulbs = stored.filter((d) => d.device.kind === "bulb" && shown.has(d.device.id)).slice(0, MAX_ITEMS);
  const read = async (d: StoredDevice): Promise<BulbStatus | null> => {
    if (!credentials) return null;
    try {
      const body = await switchBotGet<Record<string, unknown> | null>(credentials, `/devices/${encodeURIComponent(d.externalId)}/status`, fetcher);
      if (typeof body?.power !== "string") return null;
      const number = (v: unknown) => (typeof v === "number" ? v : null);
      const color = number(body.colorTemperature);
      return {
        on: body.power.toLowerCase() === "on",
        brightness: number(body.brightness),
        // 色を付けているときは、色温度が 0 で返ることがあるので、範囲の外は「なし」にする
        colorTemperature: color !== null && color >= 2700 ? color : null,
      };
    } catch (error) {
      if (error instanceof SwitchBotError) return null;
      throw error;
    }
  };
  return Object.fromEntries(await Promise.all(bulbs.map(async (d) => [d.device.id, await read(d)] as const)));
}
