// SABU6-WIDGET-SCRIPT
/*
 * SABU6 の iPhone ウィジェットの本体(Scriptable で動く。引き継ぎメモ 12 節)。
 *
 * - SABU6 のサーバー(/api/widget/script.js)から配信する。Scriptable に貼った数行が、毎回これを取り直して実行する。
 *   ここを直して main にマージすれば、iPhone では何もせずに次の更新で反映される。
 * - 秘密の値は書かない(リポジトリは公開)。合言葉は初回に聞いて、iPhone のキーチェーンに保存する。
 * - 中身(どの機能の何を出すか)は知らない。サーバーが返す項目・グラフ・一言を、決まった形で並べるだけ。
 * - Node のテストからも読むので、Scriptable の機能はこのファイルを読み込んだ時点では使わない(関数の中だけで使う)。
 */

const KEYCHAIN_KEY = "sabu6-widget-key";
const DATA_FILE = "sabu6-widget-data.json";
const CHARACTER_PREFIX = "sabu6-character-";
const SUPPORTED_VERSION = 1;
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const JST = 9 * HOUR;
/** 次の更新の目安(iOS が決めるので、この時刻より前には更新しない、という意味だけ) */
const REFRESH_MS = 15 * MINUTE;
/** これより古い値を出すときは、取得した時刻を添える */
const STALE_MS = 30 * MINUTE;

// ---- 純粋な計算(Node のテストで確かめる) ----

/** 時刻の文字(ISO)をミリ秒に。無ければ null */
function ms(iso) {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : t;
}

/** 今の目立たせ方(warnFrom を過ぎていれば warn) */
function effectiveLevel(item, now) {
  const warnFrom = ms(item.warnFrom);
  if (warnFrom !== null && now >= warnFrom) return "warn";
  return item.level || "normal";
}

/** 小サイズで大きく出すもの。focusFrom を過ぎた項目のうち、並び順で最初のもの。無ければ null */
function pickFocus(items, now) {
  for (const item of items) {
    const from = ms(item.focusFrom);
    if (from !== null && now >= from) return item;
  }
  return null;
}

/** 「2時間10分」「45分」「1日3時間」 */
function formatSpan(milliseconds) {
  const minutes = Math.max(0, Math.floor(milliseconds / MINUTE));
  if (minutes < 60) return `${minutes}分`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}時間${minutes % 60 ? `${minutes % 60}分` : ""}`;
  return `${Math.floor(hours / 24)}日${hours % 24 ? `${hours % 24}時間` : ""}`;
}

/** 項目の本文(経過時間・残り・文字)を、時刻を固定した文字で(1行のウィジェットと「更新したときの値」で使う) */
function staticMain(item, now) {
  const since = ms(item.since);
  const until = ms(item.until);
  if (since !== null) return formatSpan(now - since) + (item.text ? ` ${item.text}` : "");
  if (until !== null) return until > now ? `あと${formatSpan(until - now)}` : `${formatSpan(now - until)}超過`;
  return item.text || "";
}

/** 押したときの URL(サーバーの core/shared/widget.ts の buildOpenUrl と同じ計算) */
function buildOpenUrl(template, host, path, shortcutName) {
  return template
    .replace(/\{host\}/g, host)
    .replace(/\{name\}/g, encodeURIComponent(shortcutName))
    .replace(/\{path\}/g, template.startsWith("shortcuts:") ? encodeURIComponent(path) : path);
}

/** 押したときの開き方の説明(アプリの中のメニューに出す) */
function openLabel(open) {
  const t = (open && open.template) || "";
  if (t.startsWith("shortcuts:")) return `ショートカット経由(「${open.shortcutName}」)`;
  if (t.startsWith("webapp:")) return "ホーム画面の SABU6(webapp://)";
  if (t.startsWith("https:")) return "Safari";
  return `自分で決めた形(${t})`;
}

/** 次に更新してよい時刻(15分後。それより前に目立たせ方が変わる時刻があれば、その時刻。ただし5分より先) */
function nextRefresh(data, now) {
  let next = now + REFRESH_MS;
  for (const item of data.items || []) {
    for (const t of [ms(item.warnFrom), ms(item.focusFrom), ms(item.until)]) {
      if (t !== null && t > now && t < next) next = t;
    }
  }
  return Math.max(next, now + 5 * MINUTE);
}

/** ウィジェットの Parameter から、出すグラフを選ぶ(グラフの名前と同じか「グラフ」なら最初のもの) */
function pickChart(charts, parameter) {
  const p = (parameter || "").trim();
  if (!p || !charts || charts.length === 0) return null;
  return charts.find((c) => c.label === p) || (p === "グラフ" ? charts[0] : null);
}

/** グラフの時間の幅(大きさごと) */
function chartWindow(family, now) {
  const hour = Math.floor(now / HOUR) * HOUR;
  if (family === "small" || family === "accessoryRectangular") return { from: hour - 3 * HOUR, to: hour + 21 * HOUR };
  if (family === "large") return { from: hour - 6 * HOUR, to: hour + 66 * HOUR };
  return { from: hour - 6 * HOUR, to: hour + 42 * HOUR };
}

/** 縦軸の範囲(変化を大きく見せすぎないよう、幅は6hPa以上にする) */
function valueRange(values) {
  let min = Math.min(...values);
  let max = Math.max(...values);
  const minSpan = 6;
  if (max - min < minSpan) {
    const mid = (max + min) / 2;
    min = mid - minSpan / 2;
    max = mid + minSpan / 2;
  }
  return { min: Math.floor(min - 0.5), max: Math.ceil(max + 0.5) };
}

/** 日本時間の時(0〜23) */
function jstHour(t) {
  return Math.floor(((t + JST) % (24 * HOUR)) / HOUR);
}

/** 日本時間の「12/3」 */
function jstDay(t) {
  const d = new Date(t + JST);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
}

/** 日本時間の「9:40」 */
function jstClock(t) {
  const d = new Date(t + JST);
  return `${d.getUTCHours()}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

// ---- 色と文字(Scriptable の中だけで使う) ----

function palette(accessory) {
  if (accessory) {
    const white = Color.white();
    return { text: white, sub: new Color("#ffffff", 0.75), warn: white, line: white, background: null };
  }
  return {
    text: Color.dynamic(new Color("#1d1d1f"), new Color("#f5f5f7")),
    sub: Color.dynamic(new Color("#6e6e73"), new Color("#a1a1a6")),
    // 共通のグラフの色(--chart-series と同じ)
    warn: Color.dynamic(new Color("#b26b00"), new Color("#d28e05")),
    line: Color.dynamic(new Color("#3d5a80"), new Color("#98c1d9")),
    background: Color.dynamic(new Color("#ffffff"), new Color("#1c1c1e")),
  };
}

function addLabel(stack, text, font, color, lines) {
  const t = stack.addText(text);
  t.font = font;
  t.textColor = color;
  t.lineLimit = lines || 1;
  t.minimumScaleFactor = 0.6;
  return t;
}

/**
 * 項目の本文(経過時間・残り・文字)。経過時間と残りは、設定の「経過時間の出し方」に従って、iPhone が進める表示にする。
 * 残りの表示は、目標を過ぎると iOS が「過ぎてからの時間」を数え始めるので、目標の時刻に更新する(nextRefresh)。
 */
function addMain(stack, item, style, font, color, now, withText = true) {
  const since = ms(item.since);
  const until = ms(item.until);
  const base = since !== null ? since : until;
  if (base === null) return addLabel(stack, item.text || "", font, color);
  if (style === "static") return addLabel(stack, staticMain(withText ? item : { ...item, text: null }, now), font, color);
  if (since === null && until !== null) addLabel(stack, until > now ? "あと" : "超過", font, color);
  const d = stack.addDate(new Date(base));
  if (style === "timer") d.applyTimerStyle();
  else d.applyRelativeStyle();
  d.font = font;
  d.textColor = color;
  d.lineLimit = 1;
  d.minimumScaleFactor = 0.6;
  if (withText && since !== null && item.text) {
    stack.addSpacer(4);
    addLabel(stack, item.text, font, color);
  }
  return d;
}

function itemUrl(data, path) {
  return buildOpenUrl(data.open.template, data.open.host, path, data.open.shortcutName);
}

// ---- 大きさごとの描き方 ----

/** ロック画面の長方形: ロック画面に出す項目の上から3つを1行ずつ */
function renderAccessoryRectangular(w, data, now) {
  const c = palette(true);
  w.url = itemUrl(data, "/");
  for (const item of data.items.filter((i) => i.lock !== false).slice(0, 3)) {
    const warn = effectiveLevel(item, now) === "warn";
    const row = w.addStack();
    row.layoutHorizontally();
    row.centerAlignContent();
    const font = warn ? Font.boldSystemFont(13) : Font.systemFont(13);
    addLabel(row, `${warn ? "!" : ""}${item.label}`, Font.boldSystemFont(13), c.text);
    row.addSpacer(5);
    addMain(row, item, data.elapsed, font, c.text, now, false);
    if (item.sub) {
      row.addSpacer(5);
      addLabel(row, item.sub, Font.systemFont(11), c.sub);
    }
    row.addSpacer();
  }
  if (data.items.length === 0) addLabel(w, "SABU6", Font.boldSystemFont(13), c.text);
}

/** ロック画面の1行(時計の上): 注意の項目、無ければ最初の項目を、固定の文字で */
function renderAccessoryInline(w, data, now) {
  const item = data.items.find((i) => effectiveLevel(i, now) === "warn") || data.items[0];
  w.url = itemUrl(data, item ? item.path : "/");
  w.addText(item ? `${item.label} ${staticMain(item, now)}` : "SABU6");
}

/** ロック画面の円形: 大きく出すもの(無ければ最初の項目)の名前と値 */
function renderAccessoryCircular(w, data, now) {
  const c = palette(true);
  w.addAccessoryWidgetBackground = true;
  const item = pickFocus(data.items, now) || data.items[0];
  w.url = itemUrl(data, item ? item.path : "/");
  if (!item) return addLabel(w, "SABU6", Font.boldSystemFont(12), c.text);
  const t1 = addLabel(w, item.label, Font.boldSystemFont(11), c.text);
  t1.centerAlignText();
  const t2 = addLabel(w, staticMain(item, now), Font.systemFont(11), c.text, 2);
  t2.centerAlignText();
}

/** 小サイズ: いちばん差し迫ったものを大きく。無ければ、さぶろーと一言 */
function renderSmall(w, data, now, character, forceCharacter = false) {
  const c = palette(false);
  // 開発者向け設定「小サイズで、いつもさぶろーを出す」がオンなら、差し迫ったものがあってもさぶろーを出す
  const focus = forceCharacter || (data.debug && data.debug.forceCharacter) ? null : pickFocus(data.items, now);
  if (!focus) {
    w.url = itemUrl(data, "/");
    renderCharacter(w, data, character, 64, 4);
    return;
  }
  const warn = effectiveLevel(focus, now) === "warn";
  const color = warn ? c.warn : c.text;
  w.url = itemUrl(data, focus.path);
  const f = focus.focus || { title: focus.label, sub: focus.sub };
  addLabel(w, `${warn ? "! " : ""}${focus.icon ? `${focus.icon} ` : ""}${f.title}`, Font.boldSystemFont(14), color);
  w.addSpacer();
  const big = w.addStack();
  if (f.big) addLabel(big, f.big, Font.boldRoundedSystemFont(28), color);
  else addMain(big, focus, data.elapsed, Font.boldRoundedSystemFont(28), color, now, false);
  w.addSpacer();
  if (f.sub) addLabel(w, f.sub, Font.systemFont(12), c.sub, 2);
}

/** さぶろーの画像と一言(小サイズと中サイズの左側) */
function renderCharacter(stack, data, character, size, lines) {
  const c = palette(false);
  const top = stack.addStack();
  top.layoutHorizontally();
  if (character) {
    const img = top.addImage(character);
    img.imageSize = new Size(size, size);
    img.cornerRadius = size / 4;
  } else {
    addLabel(top, "SABU6", Font.boldRoundedSystemFont(18), c.text);
  }
  if (data.unread > 0) {
    top.addSpacer(4);
    const badge = top.addStack();
    badge.backgroundColor = new Color("#e03131");
    badge.cornerRadius = 8;
    badge.setPadding(1, 5, 1, 5);
    addLabel(badge, data.unread >= 10 ? "9+" : String(data.unread), Font.boldSystemFont(11), Color.white());
  }
  stack.addSpacer(4);
  if (data.alerts.length > 0) {
    for (const alert of data.alerts.slice(0, 2)) addLabel(stack, `! ${alert.text}`, Font.semiboldSystemFont(11), c.warn, 2);
  } else if (data.line) {
    addLabel(stack, data.line, Font.systemFont(11), c.text, lines);
  }
}

/** 経過時間・残りを数える項目か(中サイズで横に並べる) */
function isTimer(item) {
  return !!(item.since || item.until);
}

/**
 * 中サイズ(2026-12-02 ユーザー決定。ぴよログのウィジェットを参考にした形):
 * - 上の段: さぶろーの小さな画像と未読の数、「生後○日」など。基準の外の室温などは右に注意の色で。
 * - 中の段: 経過時間・残りを数える項目(ミルク・活動・おむつ)を横に3つ並べる。それぞれ押すとその画面。
 * - 下の段: そのほかの項目(気圧)。同じ ID のグラフがあれば、その1行の説明と小さなグラフ。
 */
function renderMedium(w, data, now, character, withMiniChart = true) {
  const c = palette(false);
  w.url = itemUrl(data, "/");
  renderHeader(w, data, character, c);
  w.addSpacer();
  renderColumns(w, data, data.items.filter(isTimer).slice(0, 3), now, c);
  w.addSpacer();
  const info = data.items.find((i) => !isTimer(i));
  if (info) renderInfoRow(w, data, info, now, c, withMiniChart);
}

/** 上の段 */
function renderHeader(w, data, character, c) {
  const head = w.addStack();
  head.layoutHorizontally();
  head.centerAlignContent();
  if (character) {
    const img = head.addImage(character);
    img.imageSize = new Size(22, 22);
    img.cornerRadius = 6;
    head.addSpacer(6);
  }
  if (data.unread > 0) {
    const badge = head.addStack();
    badge.backgroundColor = new Color("#e03131");
    badge.cornerRadius = 8;
    badge.setPadding(1, 5, 1, 5);
    addLabel(badge, data.unread >= 10 ? "9+" : String(data.unread), Font.boldSystemFont(11), Color.white());
    head.addSpacer(6);
  }
  addLabel(head, (data.headline || []).join("・") || "SABU6", Font.boldSystemFont(15), c.text);
  head.addSpacer();
  if (data.alerts.length > 0) addLabel(head, `! ${data.alerts[0].text}`, Font.semiboldSystemFont(11), c.warn);
}

/** 横に1行を真ん中に置く(Scriptable のスタックの中では、文字の寄せは効かないので、両側に余白を置く) */
function addCentered(stack, text, font, color) {
  const line = stack.addStack();
  line.layoutHorizontally();
  line.addSpacer();
  const t = addLabel(line, text, font, color);
  line.addSpacer();
  return t;
}

/** 中の段: 横に並べた項目(絵文字つきの名前・大きな経過時間・値・補足)。3つを均等に、それぞれ真ん中寄せで並べる */
function renderColumns(w, data, items, now, c) {
  const row = w.addStack();
  row.layoutHorizontally();
  row.addSpacer();
  items.forEach((item, index) => {
    if (index > 0) row.addSpacer();
    const warn = effectiveLevel(item, now) === "warn";
    const color = warn ? c.warn : c.text;
    const col = row.addStack();
    col.layoutVertically();
    col.size = new Size(98, 0);
    col.url = itemUrl(data, item.path);
    addCentered(col, `${warn ? "! " : ""}${item.icon ? `${item.icon} ` : ""}${item.label}`, Font.semiboldSystemFont(13), warn ? c.warn : c.sub);
    col.addSpacer(2);
    const main = col.addStack();
    main.layoutHorizontally();
    main.addSpacer();
    addMain(main, item, data.elapsed, Font.semiboldRoundedSystemFont(20), color, now, false);
    main.addSpacer();
    col.addSpacer(2);
    if (item.text) addCentered(col, item.text, Font.systemFont(12), c.sub);
    if (item.sub) addCentered(col, item.sub, Font.systemFont(12), c.sub);
  });
  row.addSpacer();
  if (items.length === 0) addLabel(row, "表示できる項目がありません", Font.systemFont(12), c.sub);
}

/** 下の段: 気圧など(同じ ID のグラフがあれば、その説明と小さなグラフ) */
function renderInfoRow(w, data, item, now, c, withMiniChart) {
  const warn = effectiveLevel(item, now) === "warn";
  const row = w.addStack();
  row.layoutHorizontally();
  row.centerAlignContent();
  row.url = itemUrl(data, item.path);
  const chart = data.charts.find((ch) => ch.id === item.id);
  const text = row.addStack();
  text.layoutVertically();
  const icon = item.icon ? `${item.icon} ` : "";
  addLabel(text, `${warn ? "! " : ""}${icon}${chart ? chart.title.split("・")[0] : item.label}`, Font.semiboldSystemFont(13), warn ? c.warn : c.sub);
  addLabel(text, [item.text, item.sub].filter(Boolean).join(" "), Font.semiboldSystemFont(14), warn ? c.warn : c.text);
  row.addSpacer(8);
  const image = chart && withMiniChart ? drawChart(chart, { from: Math.floor(now / HOUR) * HOUR - 3 * HOUR, to: Math.floor(now / HOUR) * HOUR + 27 * HOUR }, now, 360, 70, false, true) : null;
  if (image) {
    const img = row.addImage(image);
    img.imageSize = new Size(170, 33);
  } else {
    row.addSpacer();
  }
}

/** 大サイズ: 中サイズの内容(小さなグラフの代わりに、下に大きなグラフ) */
function renderLarge(w, data, now, character) {
  renderMedium(w, data, now, character, !data.charts[0]);
  const chart = data.charts[0];
  if (!chart) return;
  w.addSpacer(10);
  renderChart(w, chart, data, now, "large", false);
}

/** グラフのウィジェット(Parameter にグラフの名前を書いたもの) */
function renderChart(w, chart, data, now, family, standalone) {
  const accessory = family === "accessoryRectangular";
  const c = palette(accessory);
  if (standalone) w.url = itemUrl(data, chart.path);
  addLabel(w, chart.title, accessory ? Font.boldSystemFont(12) : Font.semiboldSystemFont(12), c.text);
  w.addSpacer(accessory ? 2 : 4);
  const size = { small: [300, 220], accessoryRectangular: [320, 104], medium: [640, 230], large: [640, 340] }[family] || [640, 230];
  const image = drawChart(chart, chartWindow(family, now), now, size[0], size[1], accessory);
  if (!image) return addLabel(w, "グラフの値がありません", Font.systemFont(11), c.sub);
  const img = w.addImage(image);
  img.resizable = true;
  img.applyFittingContentMode();
}

const BAND_COLORS = { 3: "#e8590c", 2: "#f59f00", 1: "#ffd43b", up: "#4dabf7" };

/**
 * グラフを描いた画像(1本の線、注意の帯、今の時刻の縦線、6時間ごとの目盛り)。
 * compact は中サイズの下の段に置く小さなグラフ(文字を出さない)。
 */
function drawChart(chart, range, now, width, height, accessory, compact = false) {
  const points = chart.points.filter(([t]) => t >= range.from && t <= range.to);
  if (points.length < 2) return null;
  const { min, max } = valueRange(points.map(([, v]) => v));
  const pad = compact
    ? { left: 0, right: 0, top: 4, bottom: 4 }
    : accessory
      ? { left: 2, right: 0, top: 26, bottom: 30 }
      : { left: 2, right: 50, top: 22, bottom: 28 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const x = (t) => pad.left + ((t - range.from) / (range.to - range.from)) * plotW;
  const y = (v) => pad.top + (1 - (v - min) / (max - min)) * plotH;
  const ctx = new DrawContext();
  ctx.size = new Size(width, height);
  ctx.opaque = false;
  ctx.respectScreenScale = true;
  const ink = accessory ? Color.white() : Color.dynamic(new Color("#1d1d1f"), new Color("#f5f5f7"));
  const faint = accessory ? new Color("#ffffff", 0.35) : Color.dynamic(new Color("#000000", 0.12), new Color("#ffffff", 0.18));
  const lineColor = accessory ? Color.white() : Color.dynamic(new Color("#b26b00"), new Color("#d28e05"));

  const fontSize = accessory ? 22 : 16;
  // 注意の帯(上に名前)
  ctx.setFont(Font.boldSystemFont(fontSize));
  for (const band of chart.bands) {
    const from = Math.max(band.from, range.from);
    const to = Math.min(band.to, range.to);
    if (to <= from) continue;
    const color = band.up ? BAND_COLORS.up : BAND_COLORS[band.strength];
    ctx.setFillColor(accessory ? new Color("#ffffff", 0.15 + 0.12 * band.strength) : new Color(color, 0.35));
    ctx.fillRect(new Rect(x(from), pad.top, x(to) - x(from), plotH));
    if (!compact && x(to) - x(from) >= 34) {
      ctx.setTextColor(accessory ? Color.white() : new Color(color));
      ctx.setTextAlignedCenter();
      ctx.drawTextInRect(band.label, new Rect(x(from) - 20, 0, x(to) - x(from) + 40, 20));
    }
  }

  // 6時間ごとの目盛り(0時は日付)
  ctx.setFont(Font.systemFont(fontSize));
  ctx.setTextColor(ink);
  ctx.setTextAlignedCenter();
  const firstTick = Math.ceil((range.from + JST) / (6 * HOUR)) * 6 * HOUR - JST;
  for (let t = firstTick; t <= range.to; t += 6 * HOUR) {
    const h = jstHour(t);
    ctx.setFillColor(faint);
    ctx.fillRect(new Rect(x(t), pad.top, h === 0 ? 2 : 1, plotH));
    // ロック画面は12時間ごとだけ。小さなグラフは文字を出さない
    if (!compact && x(t) > 16 && x(t) < pad.left + plotW - 16 && (!accessory || h % 12 === 0)) {
      ctx.drawTextInRect(h === 0 ? jstDay(t) : `${h}時`, new Rect(x(t) - 40, height - pad.bottom + 4, 80, fontSize + 6));
    }
  }

  // 縦軸(上と下の値。ロック画面は狭いので出さない)
  ctx.setTextAlignedLeft();
  if (!accessory && !compact) {
  ctx.drawTextInRect(String(max), new Rect(pad.left + plotW + 6, pad.top - 10, pad.right, 20));
  ctx.drawTextInRect(String(min), new Rect(pad.left + plotW + 6, pad.top + plotH - 10, pad.right, 20));
  }

  // 線
  const path = new Path();
  path.addLines(points.map(([t, v]) => new Point(x(t), y(v))));
  ctx.addPath(path);
  ctx.setStrokeColor(lineColor);
  ctx.setLineWidth(accessory ? 4 : compact ? 4 : 3.5);
  ctx.strokePath();

  // 今の時刻
  if (now >= range.from && now <= range.to) {
    ctx.setFillColor(ink);
    ctx.fillRect(new Rect(x(now) - 1, pad.top, 2, plotH));
  }
  return ctx.getImage();
}

/** 合言葉が無い・違う・取得できないときの表示 */
function renderMessage(w, text, family) {
  const accessory = String(family || "").startsWith("accessory");
  const c = palette(accessory);
  addLabel(w, "SABU6", Font.boldSystemFont(accessory ? 12 : 14), c.text);
  w.addSpacer(4);
  addLabel(w, text, Font.systemFont(accessory ? 11 : 12), c.sub, 4);
}

// ---- 取得と保存 ----

function files() {
  const fm = FileManager.local();
  return { fm, dir: fm.libraryDirectory() };
}

function readKey() {
  return Keychain.contains(KEYCHAIN_KEY) ? Keychain.get(KEYCHAIN_KEY) : null;
}

/** 値を取る。通信できなければ、前回保存した値を使う(経過時間は前回の時刻から数えるので、正しく出る) */
async function loadData(origin, key) {
  const { fm, dir } = files();
  const cache = fm.joinPath(dir, DATA_FILE);
  try {
    const r = new Request(`${origin}/api/widget/data`);
    r.headers = { Authorization: `Bearer ${key}`, "User-Agent": "SABU6-Widget" };
    r.timeoutInterval = 15;
    const body = await r.loadJSON();
    const status = r.response.statusCode;
    if (status === 401) return { error: "auth", message: body && body.error };
    if (status !== 200 || !body || body.v === undefined) throw new Error(`HTTP ${status}`);
    fm.writeString(cache, JSON.stringify({ savedAt: Date.now(), data: body }));
    return { data: body, savedAt: Date.now() };
  } catch (e) {
    if (fm.fileExists(cache)) {
      const saved = JSON.parse(fm.readString(cache));
      return { data: saved.data, savedAt: saved.savedAt, offline: true };
    }
    return { error: "network", message: String(e) };
  }
}

/** キャラクターの画像(版が変わったときだけ取り直す) */
async function loadCharacter(origin, key, data) {
  if (!data.character) return null;
  const { fm, dir } = files();
  const file = fm.joinPath(dir, `${CHARACTER_PREFIX}${data.character.version}.png`);
  if (fm.fileExists(file)) return Image.fromFile(file);
  try {
    const r = new Request(`${origin}/api/widget/character.png`);
    r.headers = { Authorization: `Bearer ${key}`, "User-Agent": "SABU6-Widget" };
    r.timeoutInterval = 15;
    const png = await r.load();
    if (r.response.statusCode !== 200) return null;
    for (const name of fm.listContents(dir)) {
      if (name.startsWith(CHARACTER_PREFIX)) fm.remove(fm.joinPath(dir, name));
    }
    fm.write(file, png);
    return Image.fromData(png);
  } catch (e) {
    return null;
  }
}

/** ウィジェットを作る。family は大きさ(アプリの中でのプレビューでは、選んだ大きさ) */
async function buildWidget(origin, family, parameter) {
  const w = new ListWidget();
  const accessory = String(family || "").startsWith("accessory");
  if (!accessory) {
    w.backgroundColor = palette(false).background;
    w.setPadding(12, 14, 12, 14);
  }
  const key = readKey();
  if (!key) {
    renderMessage(w, "Scriptable でこのスクリプトを一度開いて、合言葉を入れてね", family);
    return w;
  }
  const result = await loadData(origin, key);
  if (result.error === "auth") {
    renderMessage(w, "合言葉が違うみたい。Scriptable で開いて、入れ直してね", family);
    return w;
  }
  if (result.error) {
    renderMessage(w, "SABU6 に接続できませんでした", family);
    w.refreshAfterDate = new Date(Date.now() + REFRESH_MS);
    return w;
  }
  const data = result.data;
  const now = Date.now();
  if (data.v > SUPPORTED_VERSION) {
    renderMessage(w, "ウィジェットの更新が必要です。設定の「ウィジェット」を見てね", family);
    return w;
  }
  const chart = pickChart(data.charts, parameter);
  if (chart) {
    renderChart(w, chart, data, now, family || "medium", true);
  } else if (family === "accessoryRectangular") {
    renderAccessoryRectangular(w, data, now);
  } else if (family === "accessoryInline") {
    renderAccessoryInline(w, data, now);
  } else if (family === "accessoryCircular") {
    renderAccessoryCircular(w, data, now);
  } else {
    const character = family === "small" || family === "medium" || family === "large" ? await loadCharacter(origin, key, data) : null;
    if (family === "small") renderSmall(w, data, now, character, parameter === "さぶろー");
    else if (family === "large") renderLarge(w, data, now, character);
    else renderMedium(w, data, now, character);
  }
  // 通信できずに前回の値を出しているときは、その時刻を添える
  if (now - result.savedAt > STALE_MS && !accessory) {
    w.addSpacer(2);
    addLabel(w, `${jstClock(result.savedAt)} 時点`, Font.systemFont(9), palette(false).sub);
  }
  w.refreshAfterDate = new Date(nextRefresh(data, now));
  return w;
}

// ---- アプリの中で開いたとき(合言葉の入力とプレビュー) ----

async function askKey(origin, message) {
  for (;;) {
    const a = new Alert();
    a.title = "SABU6 の合言葉";
    a.message = message || "SABU6 の 設定 → ウィジェット で作った合言葉を貼り付けてください。";
    a.addSecureTextField("合言葉", "");
    a.addAction("保存");
    a.addCancelAction("やめる");
    if ((await a.present()) === -1) return false;
    const key = a.textFieldValue(0).trim();
    if (!key) continue;
    const result = await loadData(origin, key);
    if (result.error === "auth") {
      message = "合言葉が違います。SABU6 の画面からコピーし直してください。";
      continue;
    }
    if (result.error) {
      message = "SABU6 に接続できませんでした。通信を確かめてください(合言葉はまだ保存していません)。";
      continue;
    }
    Keychain.set(KEYCHAIN_KEY, key);
    return true;
  }
}

async function runInApp(origin) {
  if (!readKey() && !(await askKey(origin))) return;
  const previews = [
    ["ロック画面(長方形)", "accessoryRectangular", ""],
    ["ホーム画面(小)", "small", ""],
    ["ホーム画面(小・さぶろーが出るとき)", "small", "さぶろー"],
    ["ホーム画面(中)", "medium", ""],
    ["ホーム画面(大)", "large", ""],
    ["気圧などのグラフ(中)", "medium", "グラフ"],
    ["グラフ(ロック画面)", "accessoryRectangular", "グラフ"],
  ];
  for (;;) {
    // 押したときの開き方は SABU6 の設定画面で変えるので、毎回読み直して今の設定を出す
    const result = await loadData(origin, readKey());
    const data = result.data || null;
    const a = new Alert();
    a.title = "SABU6 のウィジェット";
    a.message = [
      "合言葉は保存済みです。",
      data ? `押したときの開き方: ${openLabel(data.open)}` : "SABU6 に接続できませんでした(押したときの開き方を読めません)。",
      "見たい大きさを選ぶか、押したときの動きを試してください。",
    ].join("\n");
    for (const [label] of previews) a.addAction(label);
    a.addAction("押したときの動きを試す(ホームを開く)");
    a.addDestructiveAction("合言葉を入れ直す");
    a.addCancelAction("閉じる");
    const choice = await a.present();
    if (choice === -1) return;
    if (choice === previews.length) {
      // ウィジェットを押したときと同じ URL を、Scriptable から開く(ウィジェットの更新を待たずに試せる)
      if (data) Safari.open(itemUrl(data, "/"));
      return;
    }
    if (choice === previews.length + 1) {
      await askKey(origin);
      continue;
    }
    const [, family, parameter] = previews[choice];
    const w = await buildWidget(origin, family, parameter);
    if (family === "accessoryRectangular") await w.presentAccessoryRectangular();
    else if (family === "small") await w.presentSmall();
    else if (family === "large") await w.presentLarge();
    else await w.presentMedium();
  }
}

async function main(options) {
  const origin = String(options.origin).replace(/\/+$/, "");
  if (config.runsInWidget || config.runsInAccessoryWidget) {
    const w = await buildWidget(origin, config.widgetFamily, args.widgetParameter);
    Script.setWidget(w);
  } else {
    await runInApp(origin);
  }
  Script.complete();
}

module.exports = {
  main,
  // テスト用(Node から純粋な計算だけを呼ぶ)
  _test: { openLabel, effectiveLevel, pickFocus, formatSpan, staticMain, buildOpenUrl, nextRefresh, pickChart, chartWindow, valueRange, jstHour, jstDay, jstClock },
};
