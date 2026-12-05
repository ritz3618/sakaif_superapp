/**
 * バーコードの読み取り(13-4・13-14)。スマホの背面カメラで読み、読めたら番号を返す。
 * カメラが使えないとき(許可しない、カメラが無いなど)や読めないときのために、番号を手で入れる欄も出す。
 */
import { useEffect, useRef, useState } from "react";
import { normalizeBarcode } from "../shared/barcode";

/** 何ミリ秒ごとに読むか(電池と速さの釣り合い) */
const SCAN_INTERVAL_MS = 250;

export function BarcodeScanner({ onCode, onCancel }: { onCode(code: string): void; onCancel(): void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [status, setStatus] = useState<"starting" | "scanning" | "unavailable">("starting");
  const [message, setMessage] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const done = useRef(false);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer: number | undefined;
    let stopped = false;
    const finish = (code: string) => {
      if (done.current) return;
      done.current = true;
      onCode(code);
    };
    void (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("この端末ではカメラを使えません");
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
        if (stopped || !video.current) return;
        video.current.srcObject = stream;
        await video.current.play();
        const { createDetector } = await import("./barcodeDetector");
        const detector = await createDetector();
        if (stopped) return;
        setStatus("scanning");
        let busy = false;
        timer = window.setInterval(async () => {
          if (busy || !video.current || video.current.readyState < 2) return;
          busy = true;
          try {
            for (const found of await detector.detect(video.current)) {
              const code = normalizeBarcode(found.rawValue);
              if (code) {
                finish(code);
                break;
              }
            }
          } catch {
            // 1回読めなくても、続ける
          } finally {
            busy = false;
          }
        }, SCAN_INTERVAL_MS);
      } catch (e) {
        if (stopped) return;
        setStatus("unavailable");
        setMessage(
          e instanceof DOMException && e.name === "NotAllowedError"
            ? "カメラの使用が許可されていません。設定で許可するか、番号を入力してください。"
            : `カメラを使えません(${e instanceof Error ? e.message : String(e)})。番号を入力してください。`,
        );
      }
    })();
    return () => {
      stopped = true;
      window.clearInterval(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [onCode]);

  const typedCode = normalizeBarcode(typed);
  return (
    <section className="panel meal-scanner">
      <div className="meal-sheet-head">
        <button type="button" className="meal-close" aria-label="バーコードをやめる" onClick={onCancel}>
          ‹
        </button>
        <h2>バーコードで探す</h2>
      </div>
      {status !== "unavailable" && (
        <div className="meal-scanner__view">
          <video ref={video} className="meal-scanner__video" playsInline muted />
          <div className="meal-scanner__frame" aria-hidden="true" />
          {status === "starting" && <p className="meal-scanner__hint">カメラを準備しています…</p>}
          {status === "scanning" && <p className="meal-scanner__hint">バーコードを枠に合わせてください</p>}
        </div>
      )}
      {message && <p className="message message--error">{message}</p>}
      <form
        className="meal-scanner__manual"
        onSubmit={(e) => {
          e.preventDefault();
          if (typedCode) {
            done.current = true;
            onCode(typedCode);
          }
        }}
      >
        <label className="meal-field">
          <span>番号を入力(バーコードの下の数字)</span>
          <input type="text" inputMode="numeric" autoComplete="off" value={typed} maxLength={14} onChange={(e) => setTyped(e.target.value)} />
        </label>
        <button type="submit" disabled={!typedCode}>
          この番号で探す
        </button>
        {typed.trim().length >= 8 && !typedCode && <p className="note">番号が正しくありません(8桁か13桁。最後の1桁は確認用の数字です)。</p>}
      </form>
    </section>
  );
}
