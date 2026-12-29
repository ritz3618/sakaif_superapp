/** 一覧で見つかった家電(サーバーの中だけで使う形)。2社の側の ID を持つので、画面に返すときは withoutIds を通す。 */
import type { KadenItem, ProviderResult } from "../shared/types";

export type FoundItem = KadenItem & { externalId: string };

export type ProviderFetch =
  | (Omit<Extract<ProviderResult, { status: "ok" }>, "items"> & { items: FoundItem[] })
  | Exclude<ProviderResult, { status: "ok" }>;

export function withoutIds(fetched: ProviderFetch): ProviderResult {
  if (fetched.status !== "ok") return fetched;
  return { ...fetched, items: fetched.items.map(({ externalId: _id, ...item }) => item) };
}
