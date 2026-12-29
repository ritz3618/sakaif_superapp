/** サーバーの呼び出しと、操作の送信。 */
import { useRef, useState } from "react";
import { ApiError, type FeatureScreenProps } from "../../../core/web/feature-api";
import { outcomeOf, type Outcome } from "../shared/outcome";
import type { SendItem, SendResponse } from "../shared/types";

export type ApiFetch = FeatureScreenProps["apiFetch"];

export const messageOf = (e: unknown) => (e instanceof ApiError ? e.message : "うまくいきませんでした");

export async function call<T>(apiFetch: ApiFetch, path: string, method = "GET", body?: unknown): Promise<T> {
  const res = await apiFetch(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return (await res.json()) as T;
}

export type Send = (items: SendItem[], repeat?: boolean) => Promise<void>;

/** 操作を送る。返事が来るまで、同じ場所からの次の操作は送らない(2度押しで2回送らないため) */
export function useSend(apiFetch: ApiFetch, onSent: (items: readonly SendItem[], res: SendResponse) => void) {
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const sending = useRef(false);
  const send: Send = async (items, repeat = false) => {
    if (sending.current || items.length === 0) return;
    sending.current = true;
    setBusy(true);
    setOutcome(null);
    try {
      const res = await call<SendResponse>(apiFetch, "/send", "POST", { items, repeat });
      onSent(items, res);
      setOutcome(outcomeOf(items, res));
    } catch (e) {
      setOutcome({ lines: [{ text: messageOf(e), error: true }], again: [] });
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };
  return { busy, outcome, send };
}
