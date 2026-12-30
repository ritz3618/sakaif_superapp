/** 部屋と照明のまとめ方(純粋な計算)。 */
import type { KadenDevice, KadenKind, KadenRoom, Provider } from "./types";

/** 1つの照明として扱うまとまり。SwitchBot のグループの電球は、代表の1つにだけ送る */
export interface LightUnit {
  /** 命令を送る家電(グループなら代表) */
  device: KadenDevice;
  /** まとまりに入っている照明の数 */
  count: number;
}

export function lightUnits(devices: readonly KadenDevice[], linked: boolean): LightUnit[] {
  const bulbs = devices.filter((d) => d.kind === "bulb");
  const lights = devices.filter((d) => d.kind === "light").map((device) => ({ device, count: 1 }));
  if (linked && bulbs.length > 1) return [{ device: bulbs[0]!, count: bulbs.length }, ...lights];
  return [...bulbs.map((device) => ({ device, count: 1 })), ...lights];
}

export interface RoomView {
  /** 部屋が決まっていない家電の分は null */
  room: KadenRoom | null;
  name: string;
  devices: KadenDevice[];
  units: LightUnit[];
}

/** 画面に出す部屋(出す家電が無い部屋は除く)。部屋が決まっていない家電は、最後にまとめる */
export function roomViews(rooms: readonly KadenRoom[], devices: readonly KadenDevice[]): RoomView[] {
  const shown = devices.filter((d) => !d.hidden);
  const view = (room: KadenRoom | null): RoomView => {
    const inside = shown.filter((d) => d.roomId === (room?.id ?? null));
    return { room, name: room?.name ?? "部屋が決まっていない家電", devices: inside, units: lightUnits(inside, room?.linked ?? false) };
  };
  return [...rooms.map(view), view(null)].filter((v) => v.devices.length > 0);
}

/** 部屋のカードの中では、家電の名前から部屋の名前を省く(「〇〇エアコン」→「エアコン」) */
export function shortName(name: string, roomName: string): string {
  return name.replace(roomName, "").replace(/^[\s　の・_-]+/, "").trim() || name;
}

/**
 * 部屋の最初の割り当ての案。名前に部屋の名前が入っていればその部屋。入っていなければ、2026-12-29 にユーザーから聞いた
 * 置き場所(テレビはリビング、Nature は寝室、SwitchBot の赤外線の照明は洋室)で決める。設定で直せる。
 */
export function guessRoom(device: { provider: Provider; kind: KadenKind; name: string }, rooms: readonly KadenRoom[]): number | null {
  const words = (room: KadenRoom) => room.name.split(/[・、,/\s]+/).filter((w) => w !== "");
  const byWord = (text: string) => rooms.find((r) => words(r).some((w) => text.includes(w)))?.id ?? null;
  const usual = device.provider === "nature" ? "寝室" : device.kind === "tv" ? "リビング" : device.kind === "light" ? "洋室" : null;
  return byWord(device.name) ?? (usual ? byWord(usual) : null);
}
