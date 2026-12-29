/** 一覧で見つかった家電(サーバーの中だけで使う形)。2社の側の ID を持つので、画面に返すときは withoutIds を通す。 */
import type { NatureAircon } from "../shared/commands";
import type { AirconState, KadenItem, ProviderResult } from "../shared/types";

export type FoundItem = KadenItem & {
  externalId: string;
  /** Nature のエアコンだけ: 選べる範囲と、Nature に残っている設定 */
  aircon?: { range: NatureAircon; now: AirconState | null };
};

export type ProviderFetch =
  | (Omit<Extract<ProviderResult, { status: "ok" }>, "items"> & { items: FoundItem[] })
  | Exclude<ProviderResult, { status: "ok" }>;

export function withoutIds(fetched: ProviderFetch): ProviderResult {
  if (fetched.status !== "ok") return fetched;
  return { ...fetched, items: fetched.items.map(({ externalId: _id, aircon: _aircon, ...item }) => item) };
}
