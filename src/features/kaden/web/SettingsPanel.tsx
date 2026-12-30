/** さぶリモの設定: 部屋の一覧、家電の置き場所、家電の一覧の取り直し。どれも夫婦共通。 */
import { useEffect, useState } from "react";
import { Button, Note, Panel, type FeatureScreenProps } from "../../../core/web/feature-api";
import type { KadenDevice, KadenRoom, KadenState } from "../shared/types";
import { call, messageOf, type ApiFetch } from "./api";
import { ListPanels } from "./ListPanels";
import "../kaden.css";

type Draft = { key: number; id: number | null; name: string; linked: boolean };

let nextKey = 1;
const draftOf = (r: KadenRoom): Draft => ({ key: nextKey++, id: r.id, name: r.name, linked: r.linked });

function RoomsEditor({ state, apiFetch, onState }: { state: KadenState; apiFetch: ApiFetch; onState(next: KadenState): void }) {
  const [rooms, setRooms] = useState<Draft[]>(() => state.rooms.map(draftOf));
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const change = (next: Draft[]) => {
    setRooms(next);
    setMessage({ text: "まだ保存していません", error: false });
  };
  const edit = (key: number, part: Partial<Draft>) => change(rooms.map((r) => (r.key === key ? { ...r, ...part } : r)));
  const up = (i: number) => change([...rooms.slice(0, i - 1), rooms[i]!, rooms[i - 1]!, ...rooms.slice(i + 1)]);
  const save = async () => {
    setBusy(true);
    try {
      const next = await call<KadenState>(apiFetch, "/rooms", "PUT", { rooms: rooms.map(({ id, name, linked }) => ({ id, name, linked })) });
      onState(next);
      setRooms(next.rooms.map(draftOf));
      setMessage({ text: "保存しました", error: false });
    } catch (e) {
      setMessage({ text: messageOf(e), error: true });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel title="部屋">
      <Note>上から順に、画面に並びます。変えたら「部屋を保存」を押してください。</Note>
      <ul className="kaden-list">
        {rooms.map((r, i) => (
          <li key={r.key}>
            <div className="kaden-line">
              <input type="text" className="kaden-grow" aria-label={`${i + 1}番目の部屋の名前`} maxLength={20} value={r.name} onChange={(e) => edit(r.key, { name: e.target.value })} />
              <Button variant="secondary" aria-label={`${r.name}を上へ`} disabled={i === 0} onClick={() => up(i)}>↑</Button>
              <Button
                variant="secondary"
                aria-label={`${r.name}を消す`}
                disabled={rooms.length === 1}
                onClick={() => window.confirm(`「${r.name || "名前なし"}」を消しますか?(家電は「部屋が決まっていない家電」に移ります)`) && change(rooms.filter((x) => x.key !== r.key))}
              >
                消す
              </Button>
            </div>
            <label className="kaden-check">
              <input type="checkbox" checked={r.linked} onChange={(e) => edit(r.key, { linked: e.target.checked })} />
              電球を SwitchBot のグループにしてある(まとめて1つの照明として扱う)
            </label>
          </li>
        ))}
      </ul>
      <div className="kaden-buttons">
        <Button variant="secondary" disabled={busy || rooms.length >= 20} onClick={() => change([...rooms, { key: nextKey++, id: null, name: "", linked: false }])}>部屋を足す</Button>
        <Button disabled={busy} onClick={() => void save()}>部屋を保存</Button>
      </div>
      <div aria-live="polite">{message && <Note tone={message.error ? "error" : undefined}>{message.text}</Note>}</div>
    </Panel>
  );
}

const HIDDEN = "hidden";
const NONE = "none";

function PlaceRow({ device, rooms, apiFetch, onState }: { device: KadenDevice; rooms: KadenRoom[]; apiFetch: ApiFetch; onState(next: KadenState): void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (value: string) => {
    setBusy(true);
    setError(null);
    try {
      const body = { roomId: value === HIDDEN || value === NONE ? null : Number(value), hidden: value === HIDDEN };
      onState(await call<KadenState>(apiFetch, `/devices/${device.id}/place`, "PUT", body));
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <li>
      <label className="kaden-line">
        <span className="kaden-grow">{device.name}</span>
        <select disabled={busy} value={device.hidden ? HIDDEN : (device.roomId ?? NONE)} onChange={(e) => void save(e.target.value)}>
          {rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          <option value={NONE}>決まっていない</option>
          <option value={HIDDEN}>画面に出さない</option>
        </select>
      </label>
      {error && <Note tone="error">{error}</Note>}
    </li>
  );
}

export function SettingsPanel(props: FeatureScreenProps) {
  const { apiFetch } = props;
  const [state, setState] = useState<KadenState | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    call<KadenState>(apiFetch, "/state").then(setState, (e: unknown) => setError(messageOf(e)));
  }, [apiFetch]);
  return (
    <>
      {error && <Note tone="error">{error}</Note>}
      {state && state.devices.length > 0 && (
        <Panel title="家電の部屋">
          <Note>選ぶと、すぐに保存します。「画面に出さない」にした家電は、まとめて操作するときにも送りません。</Note>
          <ul className="kaden-list">
            {state.devices.map((d) => <PlaceRow key={d.id} device={d} rooms={state.rooms} apiFetch={apiFetch} onState={setState} />)}
          </ul>
        </Panel>
      )}
      {state && <RoomsEditor state={state} apiFetch={apiFetch} onState={setState} />}
      <ListPanels {...props} onState={setState} />
    </>
  );
}
