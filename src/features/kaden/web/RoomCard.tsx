/** 部屋1つ分のカード: 照明、エアコン、テレビ。 */
import { useState } from "react";
import { Button, Note } from "../../../core/web/feature-api";
import { AIRCON_FANS, AIRCON_MODES, airconLabel, LIGHT_EXTRAS, nearestTemp } from "../shared/commands";
import { lastText } from "../shared/outcome";
import { shortName, type LightUnit, type RoomView } from "../shared/rooms";
import type { AirconFan, AirconMode, AirconState, BulbStatuses, KadenCommand, KadenDevice, SendItem, SendResponse } from "../shared/types";
import { useSend, type ApiFetch } from "./api";
import { OutcomeView, PressButton } from "./parts";

const BRIGHTNESS = [10, 30, 50, 80, 100];
const COLORS = [
  [2700, "電球色"],
  [4000, "白色"],
  [6500, "昼光色"],
] as const;

/** 照明の今の様子の文。電球は状態、赤外線は最後の操作 */
function lightText({ device }: LightUnit, statuses: BulbStatuses | null): string {
  if (device.kind !== "bulb") return lastText(device);
  const status = statuses?.[device.id];
  if (!status) return statuses ? "状態不明" : "確認中…";
  return status.on ? `オン${status.brightness === null ? "" : ` ${status.brightness}%`}` : "オフ";
}

/** 照明1つ分の細かい操作。title があれば、名前と、つける・消すも出す(部屋に照明が1つなら、見出しのボタンと重なるので出さない) */
function LightDetails({ unit, title, busy, run }: { unit: LightUnit; title: string | null; busy: boolean; run(command: KadenCommand): void }) {
  const { device } = unit;
  return (
    <div className="kaden-details">
      {title && (
        <>
          <strong>{title}</strong>
          <div className="kaden-buttons">
            <Button variant="secondary" disabled={busy} onClick={() => run({ action: "on" })}>つける</Button>
            <Button variant="secondary" disabled={busy} onClick={() => run({ action: "off" })}>消す</Button>
          </div>
        </>
      )}
      {device.kind === "bulb" ? (
        <>
          <div className="kaden-buttons" role="group" aria-label="明るさ">
            {BRIGHTNESS.map((value) => (
              <Button key={value} variant="secondary" disabled={busy} onClick={() => run({ action: "brightness", value })}>
                {value}%
              </Button>
            ))}
          </div>
          <div className="kaden-buttons" role="group" aria-label="色">
            {COLORS.map(([value, label]) => (
              <Button key={value} variant="secondary" disabled={busy} onClick={() => run({ action: "colorTemperature", value })}>
                {label}
              </Button>
            ))}
          </div>
        </>
      ) : (
        device.extras.length > 0 && (
          <div className="kaden-extras">
            {device.extras.map((action) => (
              <Button key={action} variant="secondary" disabled={busy} onClick={() => run({ action })}>
                {LIGHT_EXTRAS[action].label}
              </Button>
            ))}
          </div>
        )
      )}
    </div>
  );
}

function AirconRow({
  device,
  name,
  setting,
  onSetting,
  busy,
  run,
}: {
  device: KadenDevice;
  name: string;
  setting: AirconState;
  onSetting(next: AirconState): void;
  busy: boolean;
  run(command: KadenCommand): void;
}) {
  const [open, setOpen] = useState(false);
  const temps = device.temps?.[setting.mode] ?? [];
  const at = temps.indexOf(setting.temperature);
  const shift = (by: number) => onSetting({ ...setting, temperature: temps[at + by] ?? setting.temperature });
  const modes = (Object.keys(AIRCON_MODES) as AirconMode[]).filter((m) => device.temps?.[m]);
  if (modes.length === 0) {
    return (
      <div className="kaden-row">
        <strong>{name}</strong>
        <Note>使える温度などをまだ読めていません。設定の「家電の一覧を取得」を押してください。</Note>
      </div>
    );
  }
  return (
    <div className="kaden-row">
      <div className="kaden-line">
        <div className="kaden-name">
          <strong>{name}</strong>
          <span className="note">{lastText(device)}</span>
        </div>
        {temps.length > 0 && (
          <div className="kaden-temperature">
            <Button variant="secondary" aria-label={`${name}を1℃下げる`} disabled={busy || at <= 0} onClick={() => shift(-1)}>−</Button>
            <strong>{setting.temperature}℃</strong>
            <Button variant="secondary" aria-label={`${name}を1℃上げる`} disabled={busy || at >= temps.length - 1} onClick={() => shift(1)}>＋</Button>
          </div>
        )}
      </div>
      <div className="kaden-buttons">
        <PressButton
          className="button--secondary"
          disabled={busy}
          onPress={() => run({ action: "aircon", power: true, ...setting })}
          onLongPress={() => setOpen(true)}
        >
          {AIRCON_MODES[setting.mode].label}でつける
        </PressButton>
        <Button variant="secondary" disabled={busy} onClick={() => run({ action: "aircon", power: false, ...setting })}>止める</Button>
      </div>
      <button type="button" className="kaden-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        運転・風量 {open ? "▴" : "▾"}
      </button>
      {open && (
        <div className="kaden-selects">
          <label>
            運転
            <select
              value={setting.mode}
              onChange={(e) => {
                const mode = e.target.value as AirconMode;
                onSetting({ ...setting, mode, temperature: nearestTemp(device.temps?.[mode], setting.temperature) });
              }}
            >
              {modes.map((m) => <option key={m} value={m}>{AIRCON_MODES[m].label}</option>)}
            </select>
          </label>
          <label>
            風量
            <select value={setting.fan} onChange={(e) => onSetting({ ...setting, fan: e.target.value as AirconFan })}>
              {(Object.keys(AIRCON_FANS) as AirconFan[]).map((f) => <option key={f} value={f}>{AIRCON_FANS[f].label}</option>)}
            </select>
          </label>
        </div>
      )}
    </div>
  );
}

export function RoomCard({
  view,
  statuses,
  airconOf,
  onAircon,
  apiFetch,
  onSent,
}: {
  view: RoomView;
  statuses: BulbStatuses | null;
  airconOf(device: KadenDevice): AirconState;
  onAircon(id: number, next: AirconState): void;
  apiFetch: ApiFetch;
  onSent(items: readonly SendItem[], res: SendResponse): void;
}) {
  const { busy, outcome, send } = useSend(apiFetch, onSent);
  const [openId, setOpenId] = useState<number | null>(null);
  const { units, devices, name } = view;
  const one = (id: number) => (command: KadenCommand) => void send([{ id, command }]);
  const all = (action: "on" | "off") => void send(units.map((u) => ({ id: u.device.id, command: { action } })));
  const unitName = (u: LightUnit) => (u.count > 1 ? `電球${u.count}つ` : shortName(u.device.name, name));
  const single = units.length === 1 ? units[0]! : null;
  const opened = units.find((u) => u.device.id === openId);
  const toggle = (id: number) => setOpenId(openId === id ? null : id);

  const bulbs = units.filter((u) => u.device.kind === "bulb");
  const known = bulbs.filter((u) => statuses?.[u.device.id]);
  const lit = known.filter((u) => statuses?.[u.device.id]?.on).length;

  return (
    <section className="panel ui-panel kaden-room">
      <div className="kaden-head">
        <h2 className="ui-panel__title">{name}</h2>
        {units.length > 0 && (
          <div className="kaden-head__buttons">
            <Button variant="secondary" disabled={busy} onClick={() => all("on")}>電気つける</Button>
            <Button variant="secondary" disabled={busy} onClick={() => all("off")}>消す</Button>
          </div>
        )}
      </div>

      {single && (
        <div className="kaden-line">
          <span className="note">
            {single.count > 1 ? unitName(single) : "電気"}: {lightText(single, statuses)}
          </span>
          {(single.device.kind === "bulb" || single.device.extras.length > 0) && (
            <button type="button" className="kaden-toggle" aria-expanded={!!opened} onClick={() => toggle(single.device.id)}>
              明るさ・色 {opened ? "▴" : "▾"}
            </button>
          )}
        </div>
      )}
      {units.length > 1 && (
        <>
          <Note>
            {bulbs.length > 0 && known.length === bulbs.length ? `電球: ${bulbs.length}つ中${lit}つがオン。` : ""}
            1つずつは下のボタン。長押しで明るさと色。
          </Note>
          <div className="kaden-lamps">
            {units.map((u) => {
              const on = statuses?.[u.device.id]?.on ?? false;
              return (
                <PressButton
                  key={u.device.id}
                  className={on ? "kaden-lamp kaden-lamp--on" : "kaden-lamp"}
                  aria-pressed={u.device.kind === "bulb" ? on : undefined}
                  disabled={busy}
                  // 赤外線の照明は状態が分からず、切り替えられないので、つける・消すを選んでもらう
                  onPress={() => (u.device.kind === "bulb" ? one(u.device.id)({ action: on ? "off" : "on" }) : toggle(u.device.id))}
                  onLongPress={() => setOpenId(u.device.id)}
                >
                  <span>{unitName(u)}</span>
                  <small>{lightText(u, statuses)}</small>
                </PressButton>
              );
            })}
          </div>
        </>
      )}
      {opened && <LightDetails unit={opened} title={single ? null : unitName(opened)} busy={busy} run={one(opened.device.id)} />}

      {devices
        .filter((d) => d.kind === "aircon")
        .map((d) => (
          <AirconRow
            key={d.id}
            device={d}
            name={shortName(d.name, name)}
            setting={airconOf(d)}
            onSetting={(next) => onAircon(d.id, next)}
            busy={busy}
            run={one(d.id)}
          />
        ))}
      {devices
        .filter((d) => d.kind === "tv")
        .map((d) => (
          <div key={d.id} className="kaden-row kaden-line">
            <div className="kaden-name">
              <strong>{shortName(d.name, name)}</strong>
              <span className="note">{lastText(d)}</span>
            </div>
            <Button variant="secondary" disabled={busy} onClick={() => one(d.id)({ action: "power" })}>電源</Button>
          </div>
        ))}
      <OutcomeView busy={busy} outcome={outcome} send={send} />
    </section>
  );
}

/** いちばん上のカード: 家じゅうの電気と、部屋を選んでのまとめ操作 */
export function HouseCard({
  views,
  airconOf,
  apiFetch,
  onSent,
}: {
  views: readonly RoomView[];
  airconOf(device: KadenDevice): AirconState;
  apiFetch: ApiFetch;
  onSent(items: readonly SendItem[], res: SendResponse): void;
}) {
  const { busy, outcome, send } = useSend(apiFetch, onSent);
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<number>>(new Set());
  const rooms = views.filter((v) => v.room);
  const chosen = rooms.filter((v) => picked.has(v.room!.id));
  const lights = (from: readonly RoomView[], action: "on" | "off"): SendItem[] =>
    from.flatMap((v) => v.units.map((u) => ({ id: u.device.id, command: { action } })));
  const aircons = chosen.flatMap((v) => v.devices.filter((d) => d.kind === "aircon" && Object.keys(d.temps ?? {}).length > 0).map((device) => ({ view: v, device })));
  const airconItems = (power: boolean): SendItem[] =>
    aircons.map(({ device }) => ({ id: device.id, command: { action: "aircon", power, ...airconOf(device) } }));
  const hasLights = chosen.some((v) => v.units.length > 0);
  const toggle = (id: number) => {
    const next = new Set(picked);
    if (!next.delete(id)) next.add(id);
    setPicked(next);
  };
  return (
    <section className="panel ui-panel kaden-room">
      <h2 className="ui-panel__title">家じゅう</h2>
      <div className="kaden-buttons">
        <Button variant="secondary" disabled={busy} onClick={() => void send(lights(views, "off"))}>電気を全部消す</Button>
        <Button variant="secondary" aria-expanded={open} onClick={() => setOpen(!open)}>部屋を選んで操作 {open ? "▴" : "▾"}</Button>
      </div>
      {open && (
        <div className="kaden-details">
          <div className="kaden-chips">
            {rooms.map((v) => (
              <button key={v.room!.id} type="button" className="kaden-chip" aria-pressed={picked.has(v.room!.id)} onClick={() => toggle(v.room!.id)}>
                {v.name}
              </button>
            ))}
          </div>
          {chosen.length === 0 && <Note>操作する部屋を選んでください。</Note>}
          {hasLights && (
            <div className="kaden-buttons">
              <Button variant="secondary" disabled={busy} onClick={() => void send(lights(chosen, "on"))}>電気をつける</Button>
              <Button variant="secondary" disabled={busy} onClick={() => void send(lights(chosen, "off"))}>電気を消す</Button>
            </div>
          )}
          {aircons.length > 0 && (
            <>
              <div className="kaden-buttons">
                <Button variant="secondary" disabled={busy} onClick={() => void send(airconItems(true))}>エアコンをつける</Button>
                <Button variant="secondary" disabled={busy} onClick={() => void send(airconItems(false))}>エアコンを止める</Button>
              </div>
              <Note>つける設定: {aircons.map(({ view, device }) => `${view.name} ${airconLabel(airconOf(device), device.temps)}`).join("、")}</Note>
            </>
          )}
        </div>
      )}
      <OutcomeView busy={busy} outcome={outcome} send={send} />
    </section>
  );
}
