/** さぶリモの画面: 家じゅうの操作と、部屋ごとのカード。部屋と家電の割り当ては、設定(SettingsPanel)で直す。 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, Note, type FeatureScreenProps } from "../../core/web/feature-api";
import { initialAircon } from "./shared/commands";
import { roomViews } from "./shared/rooms";
import type { AirconState, BulbStatuses, KadenDevice, KadenList, KadenState, SendItem, SendResponse } from "./shared/types";
import { call, messageOf } from "./web/api";
import { HouseCard, RoomCard } from "./web/RoomCard";
import "./kaden.css";

export { SettingsPanel } from "./web/SettingsPanel";

/** 命令を送ってから、電球の状態が SwitchBot に反映されるまで少し待つ */
const STATUS_DELAY_MS = 1500;

export default function KadenScreen({ apiFetch, feature }: FeatureScreenProps) {
  const [state, setState] = useState<KadenState | null>(null);
  const [statuses, setStatuses] = useState<BulbStatuses | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** 画面で選んだ、まだ送っていないエアコンの設定 */
  const [drafts, setDrafts] = useState<Record<number, AirconState>>({});
  const timer = useRef<number | undefined>(undefined);
  /** 読み取りの順番。あとから送った操作より前の状態で、画面を戻さないため */
  const reading = useRef(0);

  const readStatus = useCallback(async () => {
    const turn = ++reading.current;
    // 読めなかったときは、各電球を「状態不明」にする
    const next = await call<BulbStatuses>(apiFetch, "/status").catch((): BulbStatuses => ({}));
    if (turn === reading.current) setStatuses(next);
  }, [apiFetch]);

  const load = useCallback(async () => {
    try {
      const next = await call<KadenState>(apiFetch, "/state");
      setState(next);
      setError(null);
      if (next.devices.length > 0) void readStatus();
      return next;
    } catch (e) {
      setError(messageOf(e));
      return null;
    }
  }, [apiFetch, readStatus]);

  useEffect(() => {
    void load().then(async (first) => {
      // 前の版で保存した一覧には、Nature のエアコンの選べる温度が無い。1回だけ取り直す(失敗したら、エアコンの欄に案内が出る)
      if (!first?.needsRefresh) return;
      const list = await call<KadenList>(apiFetch, "/refresh", "POST").catch(() => null);
      if (list) setState(list.state);
    });
    // ほかの画面から戻ったら、家族が操作した分も含めて読み直す
    const visible = () => document.visibilityState === "visible" && void load();
    document.addEventListener("visibilitychange", visible);
    return () => {
      document.removeEventListener("visibilitychange", visible);
      window.clearTimeout(timer.current);
      reading.current++;
    };
  }, [apiFetch, load]);

  const onSent = useCallback(
    (items: readonly SendItem[], res: SendResponse) => {
      setState((s) => s && { ...s, devices: res.devices });
      const sent = new Set(res.results.filter((r) => r.status === "sent").map((r) => r.id));
      const bulbs = items.filter((i) => sent.has(i.id) && res.devices.some((d) => d.id === i.id && d.kind === "bulb"));
      if (bulbs.length === 0) return;
      // 押した結果をすぐ出し、少しあとに本当の状態を読む
      reading.current++;
      setStatuses((all) => {
        const next = { ...all };
        for (const { id, command } of bulbs) {
          const old = next[id];
          if (!old) continue;
          if (command.action === "on" || command.action === "off") next[id] = { ...old, on: command.action === "on" };
          if (command.action === "brightness") next[id] = { ...old, on: true, brightness: command.value };
        }
        return next;
      });
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void readStatus(), STATUS_DELAY_MS);
    },
    [readStatus],
  );

  const airconOf = (device: KadenDevice) => drafts[device.id] ?? initialAircon(device);
  const views = state ? roomViews(state.rooms, state.devices) : [];

  return (
    <div>
      {error && <Note tone="error">{error}</Note>}
      {!state && !error && <Note>読み込み中…</Note>}
      {state && views.length === 0 && (
        <Note>
          操作できる家電がまだありません。<Link href={`/${feature.id}/settings/`}>設定</Link>で「家電の一覧を取得」を押してください。
        </Note>
      )}
      {views.length > 0 && <HouseCard views={views} airconOf={airconOf} apiFetch={apiFetch} onSent={onSent} />}
      {views.map((view) => (
        <RoomCard
          key={view.room?.id ?? "none"}
          view={view}
          statuses={statuses}
          airconOf={airconOf}
          onAircon={(id, next) => setDrafts((all) => ({ ...all, [id]: next }))}
          apiFetch={apiFetch}
          onSent={onSent}
        />
      ))}
    </div>
  );
}
