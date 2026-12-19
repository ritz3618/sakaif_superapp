/**
 * その日のトレーニングを画像で共有するボタン(2026-12-16 ユーザー依頼)。
 * 押すと画像を作って見せ、「共有」で iPhone の共有シート(LINE・メッセージ・写真に保存 など)を開く。
 * 共有シートは押した直後でないと開けないので、画像は先に作っておき、「共有」では作った画像を渡すだけにする。
 * 共有シートが使えない端末では、画像を保存するリンクを出す。
 * 縦横比(2026-12-19): 最初は設定の縦横比(既定は Instagram のフィードの 4:5)。画面の上のボタンで、その場だけ変えられる(設定は変えない)。
 */
import { useEffect, useState } from "react";
import type { Catalog } from "../shared/catalog";
import { SHARE_ASPECTS, type DayState, type ShareAspect } from "../shared/types";
import { shareImageFile } from "./shareImage";

export function ShareButton({ day, catalog }: { day: DayState; catalog: Catalog }) {
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [aspect, setAspect] = useState<ShareAspect>(day.shareAspect);

  useEffect(() => {
    if (!url) return;
    return () => URL.revokeObjectURL(url);
  }, [url]);

  const hasSets = day.exercises.some((e) => e.sets.some((s) => s.reps !== null));
  if (!hasSets) return null;

  const open = async (as: ShareAspect = aspect) => {
    setBusy(true);
    setError(null);
    setAspect(as);
    try {
      const f = await shareImageFile(day, catalog, as);
      setFile(f);
      setUrl(URL.createObjectURL(f));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const close = () => {
    setFile(null);
    setUrl(null);
  };
  const canShare = file !== null && typeof navigator.canShare === "function" && navigator.canShare({ files: [file] });
  const share = async () => {
    if (!file) return;
    try {
      await navigator.share({ files: [file] });
    } catch (e) {
      // 共有シートを閉じただけのときは何も出さない
      if (e instanceof DOMException && e.name === "AbortError") return;
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <>
      <button type="button" className="button--secondary button--small training-share__open" onClick={() => void open(day.shareAspect)} disabled={busy}>
        {busy ? "作成中…" : "共有"}
      </button>
      {error && !url && <span className="message message--error">{error}</span>}
      {url && (
        <div className="training-share" role="dialog" aria-modal="true" aria-label="共有する画像">
          <div className="training-share__panel">
            <div className="training-share__aspects" role="group" aria-label="縦横比">
              {SHARE_ASPECTS.map((a) => (
                <button
                  key={a}
                  type="button"
                  className={a === aspect ? "training-share__aspect training-share__aspect--on" : "training-share__aspect"}
                  aria-pressed={a === aspect}
                  disabled={busy}
                  onClick={() => a !== aspect && void open(a)}
                >
                  {a === "free" ? "全部" : a}
                </button>
              ))}
            </div>
            <div className={aspect === "free" ? "training-share__scroll" : "training-share__scroll training-share__scroll--fit"}>
              <img src={url} alt={`${day.date} のトレーニング`} />
            </div>
            <div className="training-share__actions">
              {canShare ? (
                <button type="button" className="training-share__primary" onClick={() => void share()}>
                  共有する
                </button>
              ) : (
                <a href={url} download={file?.name} className="training-share__primary">
                  画像を保存
                </a>
              )}
              <button type="button" className="button--secondary" onClick={close}>
                閉じる
              </button>
            </div>
            {!canShare && <p className="note">画像を長押ししても保存できます。</p>}
            {error && <p className="message message--error">{error}</p>}
          </div>
        </div>
      )}
    </>
  );
}
