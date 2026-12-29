/** 「まず試す版」の操作の欄。種類ごとに家電を1つ選び、実機で動くかを確かめる。 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ApiError, Button, Note, Panel, type FeatureScreenProps } from "../../../core/web/feature-api";
import { jstTime } from "../../../core/shared/time";
import { AIRCON_FANS, AIRCON_MODES, DEFAULT_AIRCON, TEMPERATURE } from "../shared/commands";
import type { AirconFan, AirconMode, AirconState, BulbStatus, CommandResult, KadenCommand, KadenDevice } from "../shared/types";

type ApiFetch = FeatureScreenProps["apiFetch"];
type Message = { tone?: "error"; text: string } | null;

const messageOf = (e: unknown) => (e instanceof ApiError ? e.message : "うまくいきませんでした");

/** 操作を1つ送る。返事が来るまで、次の操作は送らない */
function useSend(device: KadenDevice, apiFetch: ApiFetch, onChange: (device: KadenDevice) => void) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  const sending = useRef(false);
  const send = async (command: KadenCommand): Promise<boolean> => {
    if (sending.current) return false;
    sending.current = true;
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch(`/devices/${device.id}/command`, { method: "POST", body: JSON.stringify(command) });
      const result = (await res.json()) as CommandResult;
      onChange(result.device);
      setMessage({ text: `「${result.device.last?.label}」を送りました(${(result.ms / 1000).toFixed(1)}秒)` });
      return true;
    } catch (e) {
      setMessage({ tone: "error", text: messageOf(e) });
      return false;
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };
  return { busy, message, send };
}

interface ControlProps {
  device: KadenDevice;
  apiFetch: ApiFetch;
  onChange(device: KadenDevice): void;
}

function Result({ message }: { message: Message }) {
  return <div aria-live="polite">{message && <Note tone={message.tone}>{message.text}</Note>}</div>;
}

function LastOperation({ device }: { device: KadenDevice }) {
  return <Note>{device.last ? `最後の操作: ${jstTime(new Date(device.last.at))} ${device.last.label}` : "まだ操作していません"}</Note>;
}

/** 命令を送ってから、電球の状態が SwitchBot に反映されるまで少し待つ */
const STATUS_DELAY_MS = 1500;

function BulbControl({ device, apiFetch, onChange }: ControlProps) {
  const { busy, message, send } = useSend(device, apiFetch, onChange);
  const [status, setStatus] = useState<BulbStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const alive = useRef(true);

  const read = useCallback(async () => {
    try {
      const next = (await (await apiFetch(`/devices/${device.id}/status`)).json()) as BulbStatus;
      if (!alive.current) return;
      setStatus(next);
      setError(null);
    } catch (e) {
      if (alive.current) setError(messageOf(e));
    }
  }, [apiFetch, device.id]);

  useEffect(() => {
    alive.current = true;
    void read();
    return () => {
      alive.current = false;
      window.clearTimeout(timer.current);
    };
  }, [read]);

  const run = async (command: KadenCommand) => {
    window.clearTimeout(timer.current);
    if ((await send(command)) && alive.current) timer.current = window.setTimeout(() => void read(), STATUS_DELAY_MS);
  };

  return (
    <>
      <p className="kaden-state">
        {status
          ? `今の状態: ${status.on ? "オン" : "オフ"}${status.brightness !== null ? ` / 明るさ ${status.brightness}%` : ""}${status.colorTemperature !== null ? ` / ${status.colorTemperature}K` : ""}`
          : error
            ? "今の状態: 不明"
            : "今の状態: 読み込み中…"}
      </p>
      <div className="kaden-buttons">
        <Button disabled={busy} onClick={() => run({ action: "on" })}>つける</Button>
        <Button disabled={busy} onClick={() => run({ action: "off" })}>消す</Button>
      </div>
      <div className="kaden-buttons">
        {[20, 50, 100].map((value) => (
          <Button key={value} variant="secondary" disabled={busy} onClick={() => run({ action: "brightness", value })}>
            {value}%
          </Button>
        ))}
      </div>
      <div className="kaden-buttons">
        {([[2700, "電球色"], [4000, "白色"], [6500, "昼光色"]] as const).map(([value, label]) => (
          <Button key={value} variant="secondary" disabled={busy} onClick={() => run({ action: "colorTemperature", value })}>
            {label}
          </Button>
        ))}
      </div>
      <Result message={message} />
      {error && <Note tone="error">{error}</Note>}
      <Button variant="secondary" disabled={busy} onClick={() => void read()}>状態を読み直す</Button>
    </>
  );
}

function AirconControl({ device, apiFetch, onChange }: ControlProps) {
  const { busy, message, send } = useSend(device, apiFetch, onChange);
  const [setting, setSetting] = useState<AirconState>(device.aircon ?? DEFAULT_AIRCON);
  const shift = (by: number) =>
    setSetting((s) => ({ ...s, temperature: Math.min(TEMPERATURE.max, Math.max(TEMPERATURE.min, s.temperature + by)) }));
  return (
    <>
      <LastOperation device={device} />
      <div className="kaden-temperature">
        <Button variant="secondary" aria-label="1℃下げる" disabled={busy || setting.temperature <= TEMPERATURE.min} onClick={() => shift(-1)}>−</Button>
        <strong>{setting.temperature}℃</strong>
        <Button variant="secondary" aria-label="1℃上げる" disabled={busy || setting.temperature >= TEMPERATURE.max} onClick={() => shift(1)}>＋</Button>
      </div>
      <div className="kaden-selects">
        <label>
          運転
          <select value={setting.mode} onChange={(e) => setSetting({ ...setting, mode: e.target.value as AirconMode })}>
            {Object.entries(AIRCON_MODES).map(([key, { label }]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
        <label>
          風量
          <select value={setting.fan} onChange={(e) => setSetting({ ...setting, fan: e.target.value as AirconFan })}>
            {Object.entries(AIRCON_FANS).map(([key, { label }]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
      </div>
      <div className="kaden-buttons">
        <Button disabled={busy} onClick={() => send({ action: "aircon", power: true, ...setting })}>
          {AIRCON_MODES[setting.mode].label}でつける
        </Button>
        <Button disabled={busy} onClick={() => send({ action: "aircon", power: false, ...setting })}>止める</Button>
      </div>
      <Note>温度・運転・風量は、「つける」を押したときに送ります。</Note>
      <Result message={message} />
    </>
  );
}

/** 自分でボタンを登録した家電: 普通の命令と、ボタンの名前の指定の、どちらで動くかを試す */
function RemoteControl({ device, apiFetch, onChange }: ControlProps) {
  const { busy, message, send } = useSend(device, apiFetch, onChange);
  const [name, setName] = useState("");
  const tv = device.kind === "tv";
  return (
    <>
      <LastOperation device={device} />
      <h3 className="kaden-method">{device.diy ? "方法A: 普通の命令" : "操作"}</h3>
      <div className="kaden-buttons">
        <Button disabled={busy} onClick={() => send({ action: "on" })}>{tv ? "電源(オン)" : "つける"}</Button>
        <Button disabled={busy} onClick={() => send({ action: "off" })}>{tv ? "電源(オフ)" : "消す"}</Button>
      </div>
      {!tv && (
        <div className="kaden-buttons">
          <Button variant="secondary" disabled={busy} onClick={() => send({ action: "brightnessDown" })}>暗く</Button>
          <Button variant="secondary" disabled={busy} onClick={() => send({ action: "brightnessUp" })}>明るく</Button>
        </div>
      )}
      {device.diy && (
        <>
          <h3 className="kaden-method">方法B: ボタンの名前を指定</h3>
          <form
            className="kaden-name"
            onSubmit={(e) => {
              e.preventDefault();
              void send({ action: "button", name });
            }}
          >
            <input type="text" aria-label="ボタンの名前" placeholder={tv ? "例: 電源" : "例: ON"} maxLength={50} autoCapitalize="off" autoCorrect="off" value={name} onChange={(e) => setName(e.target.value)} />
            <Button type="submit" variant="secondary" disabled={busy || name.trim() === ""}>送る</Button>
          </form>
        </>
      )}
      <Result message={message} />
    </>
  );
}

/** 種類ごとの欄。同じ種類が2台以上あれば、試す1台を選ぶ */
function KindPanel({ title, devices, children }: { title: string; devices: KadenDevice[]; children: (device: KadenDevice) => ReactNode }) {
  const [id, setId] = useState<number | null>(null);
  const device = devices.find((d) => d.id === id) ?? (devices.length === 1 ? devices[0] : undefined);
  if (devices.length === 0) return null;
  return (
    <Panel title={title}>
      {devices.length === 1 ? (
        <p className="kaden-state">{devices[0]!.name}</p>
      ) : (
        <select className="kaden-pick" aria-label={`試す${title}`} value={device?.id ?? ""} onChange={(e) => setId(Number(e.target.value))}>
          <option value="" disabled>試す1台を選ぶ</option>
          {devices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
      )}
      {device && children(device)}
    </Panel>
  );
}

export function TryPanels({ devices, apiFetch, onChange }: { devices: KadenDevice[]; apiFetch: ApiFetch; onChange(device: KadenDevice): void }) {
  const of = (kind: KadenDevice["kind"]) => devices.filter((d) => d.kind === kind);
  return (
    <>
      <Panel title="操作を試す">
        <Note>家電が本当に動くかを確かめるための画面です。「送りました」は SwitchBot が受け付けたという意味で、赤外線の家電が動いたかは、実物を見て確かめてください。</Note>
      </Panel>
      <KindPanel title="電球" devices={of("bulb")}>{(d) => <BulbControl key={d.id} device={d} apiFetch={apiFetch} onChange={onChange} />}</KindPanel>
      <KindPanel title="エアコン" devices={of("aircon")}>{(d) => <AirconControl key={d.id} device={d} apiFetch={apiFetch} onChange={onChange} />}</KindPanel>
      <KindPanel title="赤外線の照明" devices={of("light")}>{(d) => <RemoteControl key={d.id} device={d} apiFetch={apiFetch} onChange={onChange} />}</KindPanel>
      <KindPanel title="テレビ" devices={of("tv")}>{(d) => <RemoteControl key={d.id} device={d} apiFetch={apiFetch} onChange={onChange} />}</KindPanel>
    </>
  );
}
