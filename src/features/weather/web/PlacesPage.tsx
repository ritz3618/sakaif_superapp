/**
 * 地点の管理(夫婦共通の一覧)。「現在地を使う」と地名検索で登録し、名前を付ける(10-4、10-9)。
 * 郵便番号での検索は作らない(使う検索のどちらも対応していないため。2026-12-01 ユーザー決定)。
 */
import { useCallback, useEffect, useState } from "react";
import { Link } from "../../../core/web/feature-api";
import type { Place, WeatherState } from "../shared/types";

type ApiFetch = (path: string, init?: RequestInit) => Promise<Response>;

interface Candidate {
  name: string;
  address: string;
  latitude: number;
  longitude: number;
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** 現在地を取る(許可が無ければ、理由を返す) */
export function currentPosition(timeout = 10000): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (!("geolocation" in navigator)) {
      reject(new Error("この端末では現在地を使えません"));
      return;
    }
    navigator.geolocation.getCurrentPosition(resolve, (error) => {
      reject(new Error(error.code === error.PERMISSION_DENIED ? "位置情報の利用が許可されていません(iPhone の設定で許可できます)" : "現在地を取得できませんでした"));
    }, { enableHighAccuracy: false, timeout, maximumAge: 10 * 60 * 1000 });
  });
}

function AddForm({ candidate, apiFetch, onAdded, onCancel }: { candidate: Candidate; apiFetch: ApiFetch; onAdded(): void; onCancel(): void }) {
  const [name, setName] = useState(candidate.name.slice(0, 20));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const add = async () => {
    setBusy(true);
    try {
      await apiFetch("/places", { method: "POST", body: JSON.stringify({ ...candidate, name }) });
      onAdded();
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  };
  return (
    <div className="weather-card weather-addform">
      <p className="weather-note">{candidate.address}</p>
      <label className="weather-field">
        名前(例: 自宅、実家)
        <input type="text" value={name} maxLength={20} onChange={(e) => setName(e.target.value)} />
      </label>
      {error && <p className="weather-error">{error}</p>}
      <div className="buttons">
        <button type="button" className="button--secondary" disabled={busy} onClick={onCancel}>
          やめる
        </button>
        <button type="button" disabled={busy || !name.trim()} onClick={add}>
          この名前で登録
        </button>
      </div>
    </div>
  );
}

function PlaceRow({
  place,
  index,
  count,
  apiFetch,
  onChanged,
  onMove,
}: {
  place: Place;
  index: number;
  count: number;
  apiFetch: ApiFetch;
  onChanged(): void;
  onMove(delta: number): void;
}) {
  const [name, setName] = useState(place.name);
  const [error, setError] = useState<string | null>(null);
  const run = async (action: () => Promise<unknown>) => {
    try {
      await action();
      setError(null);
      onChanged();
    } catch (e) {
      setError(message(e));
    }
  };
  return (
    <li className="weather-place">
      <div className="weather-place__row">
        <input type="text" value={name} maxLength={20} aria-label="地点の名前" onChange={(e) => setName(e.target.value)} />
        <button
          type="button"
          className="button--small"
          disabled={!name.trim() || name === place.name}
          onClick={() => run(() => apiFetch(`/places/${place.id}`, { method: "PATCH", body: JSON.stringify({ name }) }))}
        >
          保存
        </button>
        <button type="button" className="button--secondary button--small" aria-label="上へ" disabled={index === 0} onClick={() => onMove(-1)}>
          ↑
        </button>
        <button type="button" className="button--secondary button--small" aria-label="下へ" disabled={index === count - 1} onClick={() => onMove(1)}>
          ↓
        </button>
        <button
          type="button"
          className="button--secondary button--small"
          onClick={() => window.confirm(`「${place.name}」を削除しますか?(これまでの記録は残ります)`) && run(() => apiFetch(`/places/${place.id}`, { method: "DELETE" }))}
        >
          削除
        </button>
      </div>
      {place.address && <p className="weather-note">{place.address}</p>}
      {error && <p className="weather-error">{error}</p>}
    </li>
  );
}

export function PlacesPage({ apiFetch, featureId, state, onChanged }: { apiFetch: ApiFetch; featureId: string; state: WeatherState | null; onChanged(): Promise<void> }) {
  const [places, setPlaces] = useState<Place[]>(state?.places ?? []);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Candidate[] | null>(null);
  const [candidate, setCandidate] = useState<Candidate | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (state) setPlaces(state.places);
  }, [state]);

  const refresh = useCallback(async () => {
    await onChanged();
  }, [onChanged]);

  const search = async () => {
    setBusy(true);
    setError(null);
    try {
      const response = await apiFetch(`/places/search?q=${encodeURIComponent(query.trim())}`);
      setResults((await response.json()) as Candidate[]);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  const useHere = async () => {
    setBusy(true);
    setError(null);
    try {
      const pos = await currentPosition();
      const { latitude, longitude } = pos.coords;
      const response = await apiFetch(`/places/reverse?lat=${latitude}&lon=${longitude}`);
      const { name } = (await response.json()) as { name: string | null };
      setCandidate({ name: name ?? "現在地", address: name ? `現在地(${name}付近)` : "現在地", latitude, longitude });
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  const move = async (index: number, delta: number) => {
    const next = [...places];
    const [item] = next.splice(index, 1);
    next.splice(index + delta, 0, item!);
    setPlaces(next);
    try {
      await apiFetch("/places/order", { method: "POST", body: JSON.stringify({ ids: next.map((p) => p.id) }) });
      await refresh();
    } catch (e) {
      setError(message(e));
    }
  };

  return (
    <div className="weather-places">
      <p>
        <Link href={`/${featureId}/`}>‹ 気圧の画面に戻る</Link>
      </p>
      <section className="weather-card">
        <h2 className="weather-card__title">地点を追加</h2>
        <div className="buttons">
          <button type="button" disabled={busy} onClick={useHere}>
            現在地を使う
          </button>
        </div>
        <form
          className="weather-search"
          onSubmit={(e) => {
            e.preventDefault();
            if (query.trim().length >= 2) void search();
          }}
        >
          <input type="search" value={query} placeholder="地名で検索(例: 横浜市、札幌市中央区)" onChange={(e) => setQuery(e.target.value)} enterKeyHint="search" />
          <button type="submit" disabled={busy || query.trim().length < 2}>
            検索
          </button>
        </form>
        {error && <p className="weather-error">{error}</p>}
        {results && results.length === 0 && <p className="weather-note">見つかりませんでした。市区町村の名前で試してください。</p>}
        {results && results.length > 0 && !candidate && (
          <ul className="weather-results">
            {results.map((r, i) => (
              <li key={`${r.latitude},${r.longitude},${i}`}>
                <button type="button" className="weather-result" onClick={() => setCandidate(r)}>
                  {r.address}
                </button>
              </li>
            ))}
          </ul>
        )}
        {candidate && (
          <AddForm
            candidate={candidate}
            apiFetch={apiFetch}
            onCancel={() => setCandidate(null)}
            onAdded={() => {
              setCandidate(null);
              setResults(null);
              setQuery("");
              void refresh();
            }}
          />
        )}
        <p className="weather-note">地名検索: 国土地理院の住所検索(見つからないときは Open-Meteo の地名検索)。郵便番号では検索できません。</p>
      </section>
      <section className="weather-card">
        <h2 className="weather-card__title">登録した地点(夫婦共通)</h2>
        {places.length === 0 && <p className="weather-note">まだありません。</p>}
        <ul>
          {places.map((p, i) => (
            <PlaceRow key={`${p.id}-${p.name}`} place={p} index={i} count={places.length} apiFetch={apiFetch} onChanged={() => void refresh()} onMove={(d) => void move(i, d)} />
          ))}
        </ul>
        <p className="weather-note">どの地点を見るかは、人ごとに選べます(画面の上のタブ)。</p>
      </section>
    </div>
  );
}
