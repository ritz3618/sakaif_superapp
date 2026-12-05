/**
 * バーコードを読む部品(13-14)。画面でバーコードを読むときだけ、動的に読み込む(重いので、ふだんの画面には入れない)。
 * iPhone の Safari には BarcodeDetector が無い(caniuse で未対応)ため、ZXing を WebAssembly にした barcode-detector(MIT)を使う。
 * WebAssembly の本体は、外部の CDN ではなくこのアプリから配る(既定の jsDelivr を使わない。どこで何を読んだかを外に出さないため)。
 * ブラウザに BarcodeDetector があり、JAN(EAN-13)を読めるときは、そちらを使う(速い)。
 */
import { BarcodeDetector as Ponyfill, prepareZXingModule } from "barcode-detector/ponyfill";
import wasmUrl from "zxing-wasm/reader/zxing_reader.wasm?url";

/** 読むバーコードの種類(食品の JAN/EAN と UPC-A) */
export const FORMATS = ["ean_13", "ean_8", "upc_a"] as const;

export interface Detector {
  detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]>;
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
