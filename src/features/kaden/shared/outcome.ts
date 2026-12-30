/** 最後の操作と、送った結果の文(純粋な計算)。 */
import { jstDate, jstDateTimeLabel, jstTime } from "../../../core/shared/time";
import type { KadenDevice, SendItem, SendResponse } from "./types";

/** 「最後の操作 21:05 暖房 22℃」。今日でなければ日付も付ける */
export function lastText(device: KadenDevice, now = new Date()): string {
  if (!device.last) return "まだ操作していません";
  const at = new Date(device.last.at);
  return `最後の操作 ${jstDate(at) === jstDate(now) ? jstTime(at) : jstDateTimeLabel(at)} ${device.last.label}`;
}

export interface Outcome {
  /** 送れたとき・送れなかったときの文 */
  lines: { text: string; error: boolean }[];
  /** もう一度送れるもの(失敗したものか、送らずに確かめているもの) */
  again: { items: SendItem[]; label: string; repeat: boolean }[];
}

/** 送った結果を、画面の文にする */
export function outcomeOf(items: readonly SendItem[], res: SendResponse): Outcome {
  const name = (id: number) => res.devices.find((d) => d.id === id)?.name ?? "家電";
  const pick = (status: string) => res.results.filter((r) => r.status === status);
  const itemsOf = (ids: readonly number[]) => items.filter((i) => ids.includes(i.id));
  const sent = pick("sent");
  const skipped = pick("skipped");
  const failed = pick("failed");
  const lines: Outcome["lines"] = [];
  if (sent.length > 0) {
    const label = res.devices.find((d) => d.id === sent[0]!.id)?.last?.label ?? "操作";
    lines.push({ text: `${sent.length === 1 ? `「${label}」を` : `${sent.length}台に`}送りました(${(res.ms / 1000).toFixed(1)}秒)`, error: false });
  }
  if (skipped.length > 0) {
    lines.push({
      text: `${skipped.map((r) => name(r.id)).join("、")}は、前に「つける」を送っているので、送っていません。ついているときに送ると、色が変わることがあります。`,
      error: false,
    });
  }
  for (const r of failed) lines.push({ text: `${name(r.id)}: ${r.message ?? "送れませんでした"}`, error: true });
  return {
    lines,
    again: [
      ...(skipped.length > 0 ? [{ items: itemsOf(skipped.map((r) => r.id)), label: "それでもつける", repeat: true }] : []),
      ...(failed.length > 0 ? [{ items: itemsOf(failed.map((r) => r.id)), label: "失敗した分を送り直す", repeat: true }] : []),
    ],
  };
}
