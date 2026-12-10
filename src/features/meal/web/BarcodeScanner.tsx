/**
 * バーコードの読み取り(13-4・13-14)。スマホの背面カメラで読み、読めたら番号を返す。
 * カメラが使えないとき(許可しない、カメラが無いなど)や読めないときのために、番号を手で入れる欄も出す。
 *
 * 読み方は2つ(2026-12-10。ユーザー指定「毎回カメラの許可を聞かれる」への対応):
 * - 動画で読む(live): カメラの映像を続けて読む。撮らなくてよいが、ブラウザのカメラの許可が要る。
 *   iPhone のホーム画面に追加したアプリでは、この許可を覚えておけず、開き直すたびに聞かれる(アプリ側では防げない。
 *   WebKit の不具合報告 https://bugs.webkit.org/show_bug.cgi?id=215884 や開発者の報告による。Apple の文書は無い)。
 * - 写真で読む(photo): 端末のカメラで1枚撮って、その写真から読む(<input type="file" capture>)。
 *   端末のカメラの画面を使うので、ブラウザのカメラの許可は聞かれない。写真は端末の中で読むだけで、送らない・残さない。
 * 最後に選んだ読み方を、この端末に覚えておく(写真なら、次から「バーコード」のボタンで、すぐカメラが開く)。
 *
 * 続けて読む(continuous。2026-12-10。ユーザー指定): 読めても閉じずに次を読む。同じ番号は1回だけ返す。
 * 読んだものの一覧(children)を映像の下に出し、その場で「＋」で記録できる。
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { normalizeBarcode } from "../shared/barcode";

export type BarcodeMode = "live" | "photo";
const MODE_KEY = "meal.barcodeMode";

/** この端末で最後に選んだ読み方 */
export function barcodeMode(): BarcodeMode {
  try {
    return localStorage.getItem(MODE_KEY) === "photo" ? "photo" : "live";
  } catch {
    return "live";
  }
}

function saveBarcodeMode(mode: BarcodeMode) {
  try {
    localStorage.setItem(MODE_KEY, mode);
  } catch {
    // 覚えられなくても、読むことはできる
  }
}

/** 写真で読む: 見えないファイルの入力欄と、それを開く open()。読めたら onCode、読めなければ onFail */
export function usePhotoBarcode(onCode: (code: string) => void, onFail: (message: string) => void) {
  const input = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const element = (
    <input
      ref={input}
      type="file"
      accept="image/*"
      capture="environment"
      hidden
      onChange={async (e) => {
        const file = e.target.files?.[0];
        e.target.value = "";
        if (!file) return;
        setReading(true);
        try {
          const { readBarcodeFromPhoto } = await import("./barcodeDetector");
          const code = await readBarcodeFromPhoto(file);
          if (code) onCode(code);
          else onFail("写真からバーコードを読めませんでした。バーコードの全体が大きく、ぼやけずに写るように撮り直してください。");
        } catch (err) {
          onFail(`写真を読めませんでした(${err instanceof Error ? err.message : String(err)})。`);
        } finally {
          setReading(false);
        }
      }}
    />
  );
  return { element, open: () => input.current?.click(), reading };
}

/** 何ミリ秒ごとに読むか(電池と速さの釣り合い) */
const SCAN_INTERVAL_MS = 250;

export function BarcodeScanner({
  onCode,
  onCancel,
  initialMessage,
  continuous = false,
  children,
}: {
  onCode(code: string): void;
  onCancel(): void;
  /** 写真から読めなかったときの知らせ(写真で読む方で開く) */
  initialMessage?: string;
  /** 読めても閉じずに、続けて読む */
  continuous?: boolean;
  /** 映像の下に出すもの(読んだものの一覧) */
  children?: ReactNode;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [mode, setMode] = useState<BarcodeMode>(() => (initialMessage ? "photo" : barcodeMode()));
  const [status, setStatus] = useState<"starting" | "scanning" | "unavailable">("starting");
  const [message, setMessage] = useState<string | null>(null);
  const [photoMessage, setPhotoMessage] = useState<string | null>(initialMessage ?? null);
  const [typed, setTyped] = useState("");
  const done = useRef(false);
  const onCodeRef = useRef(onCode);
  onCodeRef.current = onCode;
  // 続けて読むとき: この画面で読んだ番号(同じものを何度も返さない)と、最後に読んだ番号
  const seen = useRef(new Set<string>());
  const [last, setLast] = useState<string | null>(null);
  const deliver = (code: string) => {
    if (done.current) return;
    if (!continuous) {
      done.current = true;
      onCodeRef.current(code);
      return;
    }
    if (seen.current.has(code)) return;
    seen.current.add(code);
    setLast(code);
    onCodeRef.current(code);
  };
  const deliverRef = useRef(deliver);
  deliverRef.current = deliver;
  const photo = usePhotoBarcode((code) => {
    setPhotoMessage(null);
    deliver(code);
  }, setPhotoMessage);
  const choose = (next: BarcodeMode) => {
    saveBarcodeMode(next);
    setMode(next);
    setStatus("starting");
    setMessage(null);
  };

  useEffect(() => {
    if (mode !== "live") return;
    let stream: MediaStream | null = null;
    let timer: number | undefined;
    let stopped = false;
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
                deliverRef.current(code);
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
  }, [mode]);

  const typedCode = normalizeBarcode(typed);
  const count = seen.current.size;
  return (
    <section className="panel meal-scanner">
      <div className="meal-sheet-head">
        <button type="button" className="meal-close" aria-label="バーコードをやめる" onClick={onCancel}>
          ‹
        </button>
        <h2>バーコードで探す</h2>
      </div>
      {photo.element}
      {mode === "live" && status !== "unavailable" && (
        <div className="meal-scanner__view">
          <video ref={video} className="meal-scanner__video" playsInline muted />
          <div className="meal-scanner__frame" aria-hidden="true" />
          {status === "starting" && <p className="meal-scanner__hint">カメラを準備しています…</p>}
          {status === "scanning" && (
            <p className="meal-scanner__hint">
              {continuous && last ? `${last} を読みました(${count}件)。続けて次をどうぞ` : "バーコードを枠に合わせてください"}
            </p>
          )}
        </div>
      )}
      {continuous && (mode === "photo" || status === "unavailable") && last && (
        <p className="note meal-scanner__last">
          {last} を読みました({count}件)。続けて次を読めます
        </p>
      )}
      {children}
      {continuous && count > 0 && (
        <div className="buttons">
          <button type="button" className="button--secondary" onClick={onCancel}>
            読み終わる
          </button>
        </div>
      )}
      {mode === "live" && message && <p className="message message--error">{message}</p>}
      {mode === "photo" ? (
        <div className="meal-scanner__photo">
          <button type="button" disabled={photo.reading} onClick={photo.open}>
            {photo.reading ? "写真を読んでいます…" : continuous && count > 0 ? "次を撮って読む" : "カメラで撮って読む"}
          </button>
          {photoMessage && !photo.reading && <p className="message message--error">{photoMessage}</p>}
          <p className="note">
            バーコードを大きく写して撮ってください。カメラの許可は聞かれません(写真は端末の中で読むだけで、送りません)。
          </p>
          <button type="button" className="meal-link-button" onClick={() => choose("live")}>
            撮らずに映すだけで読む方にする(カメラの許可を聞かれることがあります)
          </button>
        </div>
      ) : (
        <div className="meal-scanner__photo">
          <button type="button" className="meal-link-button" onClick={() => choose("photo")}>
            毎回カメラの許可を聞かれるときは: 写真を撮って読む方にする
          </button>
        </div>
      )}
      <form
        className="meal-scanner__manual"
        onSubmit={(e) => {
          e.preventDefault();
          if (typedCode) {
            deliver(typedCode);
            setTyped("");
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
