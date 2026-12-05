/**
 * 天気・気圧の画面。要件は引き継ぎメモの10節。
 * - 上に地点のタブ(Yahoo!天気のように左右に切り替える。選んでいる地点は人ごと)
 * - その下に「気圧」「天気」「記録」の切り替え
 *   気圧(/<機能ID>/): 頭痛ーるに準拠した気圧グラフと、症状のボタン
 *   天気(/<機能ID>/forecast/): Yahoo!天気に準拠した今日・明日・1時間ごと・週間
 *   記録(/<機能ID>/records/): 自分と相手の記録
 * - 地点の管理(/<機能ID>/places/)
 * - 画面を開いたとき、位置情報が許可済みなら、20km 以内でいちばん近い登録地点に切り替える(10-8)
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useBackLink, type FeatureScreenProps } from "../../core/web/feature-api";
import { nearestPlace } from "./shared/geo";
import type { SymptomRecord, WeatherState } from "./shared/types";
import { ForecastView } from "./web/ForecastView";
import { PlacesPage, currentPosition } from "./web/PlacesPage";
import { PressureView } from "./web/PressureView";
import { RecordsView } from "./web/RecordsView";
import { useWeatherState } from "./web/useWeatherState";
import "./web/weather.css";

export { SettingsPanel } from "./web/SettingsPanel";

/** 自動の切り替えは、アプリを開いてから1回だけ試す */
let autoSwitchTried = false;

/** 位置情報の利用がすでに許可されているか(許可を求める画面は出さない) */
async function geolocationGranted(): Promise<boolean> {
  try {
    const status = await navigator.permissions?.query({ name: "geolocation" as PermissionName });
    return status?.state === "granted";
  } catch {
    return false;
  }
}

type View = "pressure" | "forecast" | "records";

function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

function PlaceTabs({ state, featureId, onSelect }: { state: WeatherState; featureId: string; onSelect(id: number): void }) {
  return (
    <nav className="weather-placetabs" aria-label="地点">
      {state.places.map((p) => (
        <button
          key={p.id}
          type="button"
          className={p.id === state.placeId ? "weather-placetab weather-placetab--on" : "weather-placetab"}
          aria-current={p.id === state.placeId}
          onClick={() => p.id !== state.placeId && onSelect(p.id)}
        >
          {p.name}
        </button>
      ))}
      <Link href={`/${featureId}/places/`} className="weather-placetab weather-placetab--add">
        {state.places.length === 0 ? "＋ 地点を登録" : "＋"}
      </Link>
    </nav>
  );
}

function ViewTabs({ view, featureId }: { view: View; featureId: string }) {
  const tabs: { view: View; label: string; href: string }[] = [
    { view: "pressure", label: "気圧", href: `/${featureId}/` },
    { view: "forecast", label: "天気", href: `/${featureId}/forecast/` },
    { view: "records", label: "記録", href: `/${featureId}/records/` },
  ];
  return (
    <div className="weather-viewbar">
      <div className="weather-viewtabs">
      {tabs.map((t) => (
        <Link key={t.view} href={t.href} className={t.view === view ? "weather-viewtab weather-viewtab--on" : "weather-viewtab"} aria-current={t.view === view ? "page" : undefined}>
          {t.label}
        </Link>
      ))}
      </div>
    </div>
  );
}

export default function WeatherScreen({ apiFetch, feature, subPath }: FeatureScreenProps) {
  const { state, error, reload, apply, patch } = useWeatherState(apiFetch);
  const now = useNow();
  const [notice, setNotice] = useState<{ text: string; undo?: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const stateRef = useRef(state);
  stateRef.current = state;

  const select = useCallback(
    async (placeId: number) => {
      setBusy(true);
      try {
        const response = await apiFetch("/select", { method: "POST", body: JSON.stringify({ placeId }) });
        apply((await response.json()) as WeatherState);
      } catch (e) {
        setNotice({ text: e instanceof Error ? e.message : String(e) });
      } finally {
        setBusy(false);
      }
    },
    [apiFetch, apply],
  );

  // 現在地で地点を切り替える(10-5g、10-8)
  useEffect(() => {
    if (!state || autoSwitchTried || !state.autoSwitch || state.places.length < 2) return;
    autoSwitchTried = true;
    void (async () => {
      if (!(await geolocationGranted())) return;
      try {
        const pos = await currentPosition(8000);
        const current = stateRef.current;
        if (!current) return;
        const near = nearestPlace(current.places, pos.coords.latitude, pos.coords.longitude);
        if (!near || near.id === current.placeId) return;
        const previous = current.placeId ?? undefined;
        await select(near.id);
        setNotice({ text: `現在地に近い「${near.name}」に切り替えました`, undo: previous });
      } catch {
        // 位置が取れないときは、何もしない
      }
    })();
  }, [state, select]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 8000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // 「予報」「記録」は気圧と並ぶタブなので、左上はホームへ戻る(地点の画面は、機能のトップへ)
  const isTab = subPath.startsWith("/forecast") || subPath.startsWith("/records");
  useBackLink(isTab ? { href: "/", label: "ホーム" } : null);

  if (subPath.startsWith("/places")) {
    return <PlacesPage apiFetch={apiFetch} featureId={feature.id} state={state} onChanged={reload} />;
  }

  const view: View = subPath.startsWith("/forecast") ? "forecast" : subPath.startsWith("/records") ? "records" : "pressure";
  if (!state) {
    return error ? <p className="message message--error">{error}</p> : <p className="message">読み込み中…</p>;
  }
  const onActive = (active: SymptomRecord[]) => patch({ active });

  return (
    <div className={busy ? "weather-screen weather-screen--busy" : "weather-screen"}>
      <PlaceTabs state={state} featureId={feature.id} onSelect={(id) => void select(id)} />
      <ViewTabs view={view} featureId={feature.id} />
      {error && <p className="weather-error">最新の状態を読み込めませんでした: {error}</p>}
      {view === "pressure" && <PressureView state={state} apiFetch={apiFetch} now={now} onActive={onActive} />}
      {view === "forecast" && <ForecastView state={state} now={now} />}
      {view === "records" && <RecordsView state={state} apiFetch={apiFetch} now={now} />}
      {notice && (
        <div className="weather-toast weather-toast--notice" role="status">
          <span className="weather-toast__text">{notice.text}</span>
          {notice.undo !== undefined && (
            <button
              type="button"
              className="button--secondary button--small"
              onClick={() => {
                const target = notice.undo!;
                setNotice(null);
                void select(target);
              }}
            >
              戻す
            </button>
          )}
        </div>
      )}
    </div>
  );
}
