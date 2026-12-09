/**
 * バーコードを読む部品(13-14)。画面でバーコードを読むときだけ、動的に読み込む(重いので、ふだんの画面には入れない)。
 * iPhone の Safari には BarcodeDetector が無い(caniuse で未対応)ため、ZXing を WebAssembly にした barcode-detector(MIT)を使う。
 * WebAssembly の本体は、外部の CDN ではなくこのアプリから配る(既定の jsDelivr を使わない。どこで何を読んだかを外に出さないため)。
 * ブラウザに BarcodeDetector があり、JAN(EAN-13)を読めるときは、そちらを使う(速い)。
 */
import { BarcodeDetector as Ponyfill, prepareZXingModule } from "barcode-detector/ponyfill";
import wasmUrl from "zxing-wasm/reader/zxing_reader.wasm?url";
import { normalizeBarcode } from "../shared/barcode";

/** 読むバーコードの種類(食品の JAN/EAN と UPC-A) */
export const FORMATS = ["ean_13", "ean_8", "upc_a"] as const;

export interface Detector {
  detect(source: HTMLVideoElement | HTMLCanvasElement): Promise<{ rawValue: string }[]>;
}

let prepared = false;

export async function createDetector(): Promise<Detector> {
  const Native = (globalThis as { BarcodeDetector?: { new (o: { formats: string[] }): Detector; getSupportedFormats(): Promise<string[]> } })
    .BarcodeDetector;
  if (Native) {
    try {
      const supported = await Native.getSupportedFormats();
      if (supported.includes("ean_13")) return new Native({ formats: FORMATS.filter((f) => supported.includes(f)) });
    } catch {
      // 使えなければ、下の WebAssembly 版にする
    }
  }
  if (!prepared) {
    prepareZXingModule({
      overrides: { locateFile: (path: string, prefix: string) => (path.endsWith(".wasm") ? wasmUrl : prefix + path) },
    });
    prepared = true;
  }
  return new Ponyfill({ formats: [...FORMATS] });
}

/** 写真の長い辺を、何 px までに縮めて読むか(大きな写真のままだと遅い。読めなければ元の大きさでも読む) */
const PHOTO_MAX_SIDE = 1600;

async function drawPhoto(file: Blob, maxSide: number | null): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = maxSide ? Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight)) : 1;
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * 撮った写真からバーコードを読む(2026-12-10)。写真は端末の中で読むだけで、どこにも送らない・残さない。
 * 読めなければ null。
 */
export async function readBarcodeFromPhoto(file: Blob): Promise<string | null> {
  const detector = await createDetector();
  for (const maxSide of [PHOTO_MAX_SIDE, null]) {
    const canvas = await drawPhoto(file, maxSide);
    for (const found of await detector.detect(canvas)) {
      const code = normalizeBarcode(found.rawValue);
      if (code) return code;
    }
  }
  return null;
}
