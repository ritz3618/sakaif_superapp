/**
 * 定点写真(段階7。2026-12-17 PR #91。見せ方は Claude の判断)。/training/photos/
 * - 週1回、同じポーズで撮って並べる(メモの決定)。写真は本人だけが見られる
 * - 上で2枚を選んで左右に並べて比べる(初期は、いちばん古い写真といちばん新しい写真)
 * - 写真は画面の中で長い辺を 1200px の JPEG にしてから送る
 */
import { useEffect, useRef, useState } from "react";
import type { PhotoInfo } from "../shared/types";
import { dateLabel } from "./format";

type ApiFetch = (path: string, init?: RequestInit) => Promise<Response>;

const MAX_SIDE = 1200;

async function toJpeg(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("写真を読み込めませんでした");
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.85).replace(/^data:image\/jpeg;base64,/, "");
  } finally {
    URL.revokeObjectURL(url);
  }
}

const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

export function PhotosView({ apiFetch, featureId, today }: { apiFetch: ApiFetch; featureId: string; today: string }) {
  const [photos, setPhotos] = useState<PhotoInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [date, setDate] = useState(today);
  const [pair, setPair] = useState<[number | null, number | null]>([null, null]);
  const file = useRef<HTMLInputElement>(null);
  const src = (id: number) => `/api/f/${featureId}/photos/${id}`;

  useEffect(() => {
    let alive = true;
    apiFetch("/photos")
      .then((r) => r.json() as Promise<PhotoInfo[]>)
      .then((p) => alive && setPhotos(p))
      .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [apiFetch]);

  if (!photos) return error ? <p className="message message--error">{error}</p> : <p className="message">読み込み中…</p>;

  const run = async (task: () => Promise<Response>) => {
    setBusy(true);
    setError(null);
    try {
      setPhotos((await (await task()).json()) as PhotoInfo[]);
      setPair([null, null]);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const upload = (f: File | undefined) => {
    if (!f) return;
    void run(async () => apiFetch("/photos", { method: "POST", body: JSON.stringify({ date, data: await toJpeg(f) }) }));
  };
  // 新しい順。比べる2枚の初期は、いちばん古い写真(左)といちばん新しい写真(右)
  const before = photos.find((p) => p.id === pair[0]) ?? photos.at(-1);
  const after = photos.find((p) => p.id === pair[1]) ?? photos[0];
  const lastDays = photos[0] ? daysBetween(photos[0].date, today) : null;

  return (
    <div className="training-screen">
      <section className="training-panel" aria-label="写真を足す">
        <h3>定点写真</h3>
        <p className="note">
          週1回、同じ場所・同じ明るさ・同じポーズで撮ると、変化が分かりやすくなります。写真は本人だけが見られます。
          {lastDays !== null && ` 前回は${lastDays === 0 ? "今日" : `${lastDays}日前`}。`}
        </p>
        <div className="training-phase__form">
          <input type="date" value={date} max={today} aria-label="撮った日" onChange={(e) => setDate(e.target.value)} />
          <button type="button" disabled={busy || !date} onClick={() => file.current?.click()}>
            {busy ? "送っています…" : "＋ 写真を足す"}
          </button>
          <input
            ref={file}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => {
              upload(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </div>
        {error && <p className="message message--error">{error}</p>}
      </section>

      {before && after && before.id !== after.id && (
        <section className="training-panel" aria-label="比べる">
          <h3>比べる({daysBetween(before.date, after.date)}日の差)</h3>
          <div className="training-photos__pair">
            {([0, 1] as const).map((side) => {
              const p = side === 0 ? before : after;
              return (
                <figure key={side}>
                  <img src={src(p.id)} alt={`${dateLabel(p.date, true)}の写真`} />
                  <select
                    value={p.id}
                    aria-label={side === 0 ? "左の写真" : "右の写真"}
                    onChange={(e) => setPair((cur) => (side === 0 ? [Number(e.target.value), cur[1] ?? after.id] : [cur[0] ?? before.id, Number(e.target.value)]))}
                  >
                    {photos.map((o) => (
                      <option key={o.id} value={o.id}>
                        {dateLabel(o.date, true)}
                      </option>
                    ))}
                  </select>
                </figure>
              );
            })}
          </div>
        </section>
      )}

      {photos.length === 0 ? (
        <p className="note">まだ写真がありません。</p>
      ) : (
        <ul className="training-photos__grid" aria-label="写真の一覧">
          {photos.map((p) => (
            <li key={p.id}>
              <img src={src(p.id)} alt={`${dateLabel(p.date, true)}の写真`} loading="lazy" />
              <span>{dateLabel(p.date, true)}</span>
              <button
                type="button"
                className="button--secondary button--small"
                disabled={busy}
                onClick={() => {
                  if (window.confirm(`${dateLabel(p.date, true)}の写真を消しますか？`)) void run(() => apiFetch(`/photos/${p.id}`, { method: "DELETE" }));
                }}
              >
                消す
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
