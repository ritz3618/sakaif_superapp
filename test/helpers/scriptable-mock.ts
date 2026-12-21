/**
 * テスト用の、Scriptable の機能の代わり(ウィジェットの本体を Node で動かすため)。
 * - 本体が、どの大きさでも最後まで動くこと(使っている機能の名前の誤りなど)を確かめる。
 * - 描いたウィジェットを、だいたいの見た目の HTML にする(実機の見た目そのものではない。大きさと並びの確認用)。
 * Scriptable の機能のうち、本体が使うものだけを用意する。
 */

type Mode = "light" | "dark";

class Color {
  constructor(
    readonly hex: string,
    readonly alpha = 1,
  ) {}
  static white() {
    return new Color("#ffffff");
  }
  static dynamic(light: Color, dark: Color) {
    return new DynamicColor(light, dark);
  }
}
class DynamicColor {
  constructor(
    readonly light: Color,
    readonly dark: Color,
  ) {}
}
type AnyColor = Color | DynamicColor;

function css(color: AnyColor | null | undefined, mode: Mode): string {
  if (!color) return "transparent";
  const c = color instanceof DynamicColor ? color[mode] : color;
  const n = parseInt(c.hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${c.alpha})`;
}

interface FontSpec {
  weight: string;
  size: number;
}
const Font = new Proxy(
  {},
  { get: (_t, name: string) => (size: number): FontSpec => ({ weight: name, size }) },
) as Record<string, (size: number) => FontSpec>;

function fontCss(font: FontSpec | undefined): string {
  if (!font) return "font-size:13px;";
  const w = /black|heavy/i.test(font.weight) ? 800 : /bold/i.test(font.weight) ? 700 : /semibold/i.test(font.weight) ? 600 : /medium/i.test(font.weight) ? 500 : 400;
  const family = /Rounded/.test(font.weight) ? "ui-rounded,system-ui,sans-serif" : "system-ui,-apple-system,sans-serif";
  return `font-size:${font.size}px;font-weight:${w};font-family:${family};`;
}

class Size {
  constructor(
    readonly width: number,
    readonly height: number,
  ) {}
}
class Point {
  constructor(
    readonly x: number,
    readonly y: number,
  ) {}
}
class Rect {
  constructor(
    readonly x: number,
    readonly y: number,
    readonly width: number,
    readonly height: number,
  ) {}
}

class MockImage {
  constructor(
    readonly kind: "drawing" | "photo" | "symbol",
    readonly svg = "",
    readonly size = new Size(0, 0),
  ) {}
  static fromFile() {
    return new MockImage("photo");
  }
  static fromData() {
    return new MockImage("photo");
  }
}

/** SF Symbols(名前だけ覚える。HTML では名前の文字で代わりに描く) */
class SFSymbol {
  constructor(readonly name: string) {}
  static named(name: string) {
    return new SFSymbol(name);
  }
  applyFont() {}
  get image() {
    return new MockImage("symbol", this.name);
  }
}

class Path {
  points: Point[] = [];
  addLines(points: Point[]) {
    this.points.push(...points);
  }
  move(p: Point) {
    this.points.push(p);
  }
  addLine(p: Point) {
    this.points.push(p);
  }
  closeSubpath() {}
  rounded: Rect | null = null;
  addRoundedRect(r: Rect) {
    this.rounded = r;
  }
}

/** 描いた操作を SVG にする(色は明るい・暗いの両方を、CSS の変数で切り替える) */
class DrawContext {
  size = new Size(0, 0);
  opaque = true;
  respectScreenScale = false;
  private ops: string[] = [];
  private fill: AnyColor = new Color("#000000");
  private stroke: AnyColor = new Color("#000000");
  private width = 1;
  private font: FontSpec = { weight: "systemFont", size: 12 };
  private textColor: AnyColor = new Color("#000000");
  private align: "start" | "middle" | "end" = "start";
  private path: Path | null = null;
  setFillColor(c: AnyColor) {
    this.fill = c;
  }
  setStrokeColor(c: AnyColor) {
    this.stroke = c;
  }
  setLineWidth(w: number) {
    this.width = w;
  }
  setFont(f: FontSpec) {
    this.font = f;
  }
  setTextColor(c: AnyColor) {
    this.textColor = c;
  }
  setTextAlignedLeft() {
    this.align = "start";
  }
  setTextAlignedCenter() {
    this.align = "middle";
  }
  setTextAlignedRight() {
    this.align = "end";
  }
  fillRect(r: Rect) {
    this.ops.push(`<rect x="${r.x}" y="${r.y}" width="${Math.max(0, r.width)}" height="${r.height}" style="fill:${colorVar(this.fill)}"/>`);
  }
  fillEllipse(r: Rect) {
    this.ops.push(`<ellipse cx="${r.x + r.width / 2}" cy="${r.y + r.height / 2}" rx="${r.width / 2}" ry="${r.height / 2}" style="fill:${colorVar(this.fill)}"/>`);
  }
  drawTextInRect(text: string, r: Rect) {
    const x = this.align === "start" ? r.x : this.align === "middle" ? r.x + r.width / 2 : r.x + r.width;
    this.ops.push(
      `<text x="${x}" y="${r.y + this.font.size}" text-anchor="${this.align}" style="${fontCss(this.font)}fill:${colorVar(this.textColor)}">${escapeHtml(text)}</text>`,
    );
  }
  addPath(p: Path) {
    this.path = p;
  }
  fillPath() {
    const r = this.path?.rounded;
    if (r) this.ops.push(`<rect x="${r.x}" y="${r.y}" width="${r.width}" height="${r.height}" rx="14" style="fill:${colorVar(this.fill)}"/>`);
    else if (this.path && this.path.points.length > 2) {
      const d = this.path.points.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
      this.ops.push(`<path d="${d} Z" style="fill:${colorVar(this.fill)}"/>`);
    }
  }
  strokePath() {
    if (!this.path) return;
    const d = this.path.points.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
    this.ops.push(`<path d="${d}" style="fill:none;stroke:${colorVar(this.stroke)};stroke-width:${this.width}"/>`);
  }
  getImage() {
    const svg = `<svg viewBox="0 0 ${this.size.width} ${this.size.height}" width="100%" xmlns="http://www.w3.org/2000/svg">${this.ops.join("")}</svg>`;
    return new MockImage("drawing", svg, this.size);
  }
}

/** SVG の中の色は、明るい・暗いを CSS の light-dark で切り替える */
function colorVar(c: AnyColor): string {
  return c instanceof DynamicColor ? `light-dark(${css(c.light, "light")},${css(c.dark, "dark")})` : css(c, "light");
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

type Element = WidgetText | WidgetDate | WidgetImage | WidgetSpacer | WidgetStack;

class WidgetText {
  font?: FontSpec;
  textColor?: AnyColor;
  lineLimit = 0;
  minimumScaleFactor = 1;
  url?: string;
  align = "left";
  constructor(readonly text: string) {}
  centerAlignText() {
    this.align = "center";
  }
  leftAlignText() {
    this.align = "left";
  }
  rightAlignText() {
    this.align = "right";
  }
}
class WidgetDate extends WidgetText {
  style = "date";
  constructor(readonly date: Date) {
    super("");
  }
  applyRelativeStyle() {
    this.style = "relative";
  }
  applyTimerStyle() {
    this.style = "timer";
  }
  applyOffsetStyle() {
    this.style = "offset";
  }
  applyTimeStyle() {
    this.style = "time";
  }
}
class WidgetImage {
  imageSize?: Size;
  tintColor?: AnyColor;
  cornerRadius = 0;
  resizable = false;
  url?: string;
  constructor(readonly image: MockImage) {}
  applyFittingContentMode() {}
  centerAlignImage() {}
}
class WidgetSpacer {
  constructor(readonly length: number | null) {}
}
class WidgetStack {
  children: Element[] = [];
  layout: "row" | "column" = "row";
  align = "flex-start";
  size = new Size(0, 0);
  spacing = 0;
  backgroundColor?: AnyColor;
  cornerRadius = 0;
  borderColor?: AnyColor;
  borderWidth = 0;
  padding: [number, number, number, number] = [0, 0, 0, 0];
  url?: string;
  addText(text: string) {
    return this.push(new WidgetText(text));
  }
  addDate(date: Date) {
    return this.push(new WidgetDate(date));
  }
  addImage(image: MockImage) {
    if (!(image instanceof MockImage)) throw new Error("addImage には画像を渡してください");
    return this.push(new WidgetImage(image));
  }
  addSpacer(length?: number) {
    return this.push(new WidgetSpacer(length ?? null));
  }
  addStack() {
    return this.push(new WidgetStack());
  }
  setPadding(t: number, l: number, b: number, r: number) {
    this.padding = [t, l, b, r];
  }
  layoutHorizontally() {
    this.layout = "row";
  }
  layoutVertically() {
    this.layout = "column";
  }
  centerAlignContent() {
    this.align = "center";
  }
  topAlignContent() {
    this.align = "flex-start";
  }
  bottomAlignContent() {
    this.align = "flex-end";
  }
  private push<T extends Element>(e: T): T {
    this.children.push(e);
    return e;
  }
}
class ListWidget extends WidgetStack {
  refreshAfterDate?: Date;
  backgroundImage?: MockImage;
  addAccessoryWidgetBackground = false;
  presented: string | null = null;
  constructor() {
    super();
    this.layout = "column";
    this.padding = [16, 16, 16, 16];
  }
  async presentSmall() {
    this.presented = "small";
  }
  async presentMedium() {
    this.presented = "medium";
  }
  async presentLarge() {
    this.presented = "large";
  }
  async presentExtraLarge() {
    this.presented = "extraLarge";
  }
  async presentAccessoryRectangular() {
    this.presented = "accessoryRectangular";
  }
  async presentAccessoryCircular() {
    this.presented = "accessoryCircular";
  }
  async presentAccessoryInline() {
    this.presented = "accessoryInline";
  }
}

/** ウィジェットの大きさ(6.1インチ級の iPhone。Apple の HIG の値) */
export const FAMILY_SIZE: Record<string, [number, number]> = {
  small: [158, 158],
  medium: [338, 158],
  large: [338, 354],
  // iPad(11インチ級、834×1194)の特大。Apple の HIG の Canvas の値
  extraLarge: [715, 342],
  accessoryRectangular: [160, 72],
  accessoryInline: [234, 26],
  accessoryCircular: [72, 72],
};

function spanText(ms: number): string {
  const minutes = Math.floor(Math.abs(ms) / 60000);
  if (minutes < 60) return `${minutes}分 ${Math.floor((Math.abs(ms) / 1000) % 60)}秒`;
  return `${Math.floor(minutes / 60)}時間${minutes % 60}分`;
}

/** 伸びる向き(Scriptable/SwiftUI と同じく、伸びる余白を持つスタックはその並びの向きに、伸びるスタックを含むスタックも同じ向きに広がる) */
function greedyAxes(e: WidgetStack): Set<"row" | "column"> {
  const axes = new Set<"row" | "column">();
  for (const c of e.children) {
    if (c instanceof WidgetSpacer && c.length === null) axes.add(e.layout);
    if (c instanceof WidgetStack) for (const a of greedyAxes(c)) axes.add(a);
  }
  if (e.size.width > 0) axes.delete("row");
  if (e.size.height > 0) axes.delete("column");
  return axes;
}

function elementHtml(e: Element, mode: Mode, now: number, accessory: boolean, parent: "row" | "column" = "column"): string {
  if (e instanceof WidgetStack) {
    const [t, l, b, r] = e.padding;
    const style = [
      "display:flex",
      `flex-direction:${e.layout}`,
      `align-items:${e.align === "center" ? "center" : e.align === "flex-end" ? "flex-end" : "flex-start"}`,
      `gap:${e.spacing}px`,
      `padding:${t}px ${r}px ${b}px ${l}px`,
      e.size.width > 0 ? `width:${e.size.width}px;flex:none` : "",
      e.size.height > 0 ? `height:${e.size.height}px` : "",
      e.backgroundColor ? `background:${css(e.backgroundColor, mode)}` : "",
      e.cornerRadius ? `border-radius:${e.cornerRadius}px` : "",
      // 枠線は内側に描く(Scriptable と同じく、大きさは変わらない)
      e.borderColor && e.borderWidth > 0 ? `box-shadow:inset 0 0 0 ${e.borderWidth}px ${css(e.borderColor, mode)}` : "",
      "min-width:0",
      // 伸びる余白を持つスタックは、Scriptable と同じく、置かれた場所いっぱいに広がる
      (() => {
        const axes = greedyAxes(e);
        const cross = parent === "row" ? "column" : "row";
        const along = axes.has(parent) ? "flex:1 1 0" : "flex:none";
        return axes.has(cross) ? `${along};align-self:stretch` : along;
      })(),
      e.size.width > 0 ? "overflow:hidden" : "",
    ].join(";");
    return `<div style="${style}">${e.children.map((c) => elementHtml(c, mode, now, accessory, e.layout)).join("")}</div>`;
  }
  if (e instanceof WidgetSpacer) return e.length === null ? `<div style="flex:1 1 0"></div>` : `<div style="flex:none;${parent === "row" ? "width" : "height"}:${e.length}px"></div>`;
  if (e instanceof WidgetImage) {
    if (e.image.kind === "drawing") {
      const w = e.imageSize?.width;
      return `<div style="${w ? `width:${w}px;flex:none` : "width:100%"}">${e.image.svg}</div>`;
    }
    if (e.image.kind === "symbol") {
      const s = e.imageSize?.width ?? 20;
      return `<div title="${e.image.svg}" style="flex:none;width:${s}px;height:${s}px;border-radius:50%;background:${css(e.tintColor ?? new Color("#888888"), mode)}"></div>`;
    }
    const s = e.imageSize?.width ?? 40;
    return `<div style="flex:none;width:${s}px;height:${s}px;border-radius:${e.cornerRadius}px;background:#c8e6c9;color:#2e7d32;font-size:10px;display:flex;align-items:center;justify-content:center">さぶろー</div>`;
  }
  const text =
    e instanceof WidgetDate
      ? e.style === "timer"
        ? (() => {
            const s = Math.floor(Math.abs(now - e.date.getTime()) / 1000);
            return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
          })()
        : spanText(now - e.date.getTime())
      : e.text;
  const lines = e.lineLimit || 1;
  const style = `${fontCss(e.font)}color:${css(e.textColor ?? new Color(accessory || mode === "dark" ? "#ffffff" : "#000000"), mode)};text-align:${e.align};display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:${lines};overflow:hidden;white-space:pre-wrap;line-height:1.1;min-width:0;flex:none;max-width:100%`;
  return `<div style="${style}">${escapeHtml(text)}</div>`;
}

/** 描いたウィジェットを、だいたいの見た目の HTML に(ロック画面は、黒っぽい背景に白で) */
export function widgetHtml(widget: unknown, family: string, mode: Mode, now: number, size?: [number, number]): string {
  const w = widget as ListWidget;
  // size: 画面の大きい iPhone(Pro Max など)の大きさで描くとき
  const [width, height] = size ?? FAMILY_SIZE[family] ?? FAMILY_SIZE.medium!;
  const accessory = family.startsWith("accessory");
  const [t, l, b, r] = accessory ? [0, 0, 0, 0] : w.padding;
  // 背景の画像(さぶろー)は、見分けがつくように緑の模様と「さぶろーの画像」の文字で代わりに描く
  const bg = accessory
    ? "rgba(40,40,60,0.9)"
    : w.backgroundImage
      ? "repeating-linear-gradient(45deg,#a5d6a7 0 12px,#c8e6c9 12px 24px)"
      : css(w.backgroundColor, mode);
  const style = `width:${width}px;height:${height}px;box-sizing:border-box;padding:${t}px ${r}px ${b}px ${l}px;background:${bg};border-radius:${accessory ? 12 : 22}px;display:flex;flex-direction:column;overflow:hidden;color-scheme:${mode}`;
  const marker = w.backgroundImage ? `<div style="position:absolute;top:8px;left:12px;font-size:11px;color:#1b5e20">さぶろーの画像</div>` : "";
  return `<div style="${style};position:relative">${marker}${w.children.map((c) => elementHtml(c, mode, now, accessory)).join("")}</div>`;
}

export interface MockOptions {
  family: string | null;
  parameter?: string;
  key?: string | null;
  /** URL ごとの応答 */
  respond: (url: string, headers: Record<string, string>) => { status: number; body: string };
  files?: Map<string, string>;
  /** 端末の画面(pt)。指定すると Device を用意する */
  device?: { width: number; height: number; isPad: boolean };
  /** URL で開かれたときの値(scriptable:///run/…?sabu6open=…) */
  queryParameters?: Record<string, string>;
}

/** 本体を、Scriptable の代わりの上で動かす。ウィジェットの大きさのときは、出来たウィジェットを返す */
export async function runWidgetScript(
  source: string,
  origin: string,
  options: MockOptions,
): Promise<{ widget: unknown; requests: string[]; opened: string[]; posted: { url: string; body: string }[] }> {
  const opened: string[] = [];
  const posted: { url: string; body: string }[] = [];
  const files = options.files ?? new Map<string, string>();
  const keychain = new Map<string, string>(options.key ? [["sabu6-widget-key", options.key]] : []);
  const requests: string[] = [];
  let widget: unknown = null;
  class Request {
    headers: Record<string, string> = {};
    timeoutInterval = 60;
    method = "GET";
    body = "";
    response: { statusCode?: number } = {};
    constructor(readonly url: string) {}
    private fetch() {
      requests.push(this.url);
      if (this.method === "POST") posted.push({ url: this.url, body: this.body });
      const r = options.respond(this.url, this.headers);
      this.response = { statusCode: r.status };
      return r.body;
    }
    async loadJSON() {
      return JSON.parse(this.fetch());
    }
    async loadString() {
      return this.fetch();
    }
    async load() {
      return new TextEncoder().encode(this.fetch());
    }
  }
  const fm = {
    libraryDirectory: () => "/lib",
    joinPath: (a: string, b: string) => `${a}/${b}`,
    fileExists: (p: string) => files.has(p),
    writeString: (p: string, s: string) => void files.set(p, s),
    readString: (p: string) => files.get(p) ?? "",
    write: (p: string) => void files.set(p, "binary"),
    remove: (p: string) => void files.delete(p),
    listContents: (dir: string) => [...files.keys()].filter((k) => k.startsWith(`${dir}/`)).map((k) => k.slice(dir.length + 1)),
  };
  const globals: Record<string, unknown> = {
    ListWidget,
    Color,
    Font,
    Size,
    Point,
    Rect,
    Path,
    DrawContext,
    Image: MockImage,
    SFSymbol,
    Request,
    FileManager: { local: () => fm },
    Keychain: { contains: (k: string) => keychain.has(k), get: (k: string) => keychain.get(k), set: (k: string, v: string) => keychain.set(k, v) },
    config: {
      runsInApp: options.family === null,
      runsInWidget: options.family !== null,
      runsInAccessoryWidget: !!options.family?.startsWith("accessory"),
      widgetFamily: options.family,
    },
    args: { widgetParameter: options.parameter ?? null, queryParameters: options.queryParameters ?? {} },
    Safari: { open: (url: string) => void opened.push(url) },
    ...(options.device
      ? { Device: { screenSize: () => ({ width: options.device!.width, height: options.device!.height }), isPad: () => options.device!.isPad } }
      : {}),
    Script: {
      name: () => "SABU6",
      setWidget: (w: unknown) => {
        widget = w;
      },
      complete: () => undefined,
    },
    Alert: class {
      present() {
        throw new Error("テストではアプリの中の表示は使いません");
      }
    },
  };
  const module = { exports: {} as { main(o: { origin: string }): Promise<void> } };
  const names = Object.keys(globals);
  new Function("module", "exports", ...names, source)(module, module.exports, ...names.map((n) => globals[n]));
  await module.exports.main({ origin });
  return { widget, requests, opened, posted };
}
