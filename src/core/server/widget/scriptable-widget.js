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
const IMAGE_PREFIX = "sabu6-widget-image-";
const LINK_PREFIX = "sabu6-link-";
/** さぶろーを出している間に使う画像(1枚)の ID。IMAGE_PREFIX・CHARACTER_PREFIX で始めない(掃除で消されないように) */
const IDLE_CHOICE_FILE = "sabu6-idle-choice.json";
const SUPPORTED_VERSION = 1;
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const JST = 9 * HOUR;
/**
 * 次の更新の目安(iOS が決めるので、この時刻より前には更新しない、という意味だけ)。
 * 経過時間は「2h 15m前」の形で、更新したときの値を出す(2026-12-02 ユーザー決定)ので、なるべく短めに頼む。
 */
const REFRESH_MS = 5 * MINUTE;
/** 注意の印(「!」は分かりにくいので、絵文字にした。2026-12-02 ユーザー要望) */
const WARN = "⚠️";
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

/** 「2h 15m」「45m」「1d 3h」(2026-12-02 ユーザー決定の書き方) */
function formatSpan(milliseconds) {
  const minutes = Math.max(0, Math.floor(milliseconds / MINUTE));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ${minutes % 60}m`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

/** 項目の本文。経過は「2h 15m前」、残りは「あと40m」、それ以外は文字。withText なら経過の後ろに値(例: 120ml)を付ける */
function staticMain(item, now, withText = true) {
  const since = ms(item.since);
  const until = ms(item.until);
  if (since !== null) return `${formatSpan(now - since)}前` + (withText && item.text ? ` ${item.text}` : "");
  if (until !== null) return until > now ? `あと${formatSpan(until - now)}` : `${formatSpan(now - until)}超過`;
  return item.text || "";
}

/**
 * さぶろーを出すときか: 今の時点で、注意(warn)になっている項目が1つも無いとき(2026-12-03 ユーザー決定)。
 * 各機能が「注意」を決める(warnFrom を過ぎた、または level が warn)。今の機能では、ミルク・おむつの目安を過ぎた、
 * 活動限界に達した、気圧が今 注意以上の時間帯、のどれかがあると出さない。目安の少し前(focusFrom)や、先の気圧の注意では隠さない。
 * 設定でオフなら出さない。Parameter が「さぶろー」ならいつも出す。
 */
function showsCharacter(data, now, parameter) {
  if ((parameter || "").trim() === "さぶろー") return true;
  return data.idleCharacter !== false && !data.items.some((item) => effectiveLevel(item, now) === "warn");
}

/**
 * さぶろーを出している間に使う画像を決める(2026-12-03 ユーザー決定)。
 * 出し始めたときにランダムに1枚選び、さぶろーを出さない表示に戻るまで同じ画像を使う。
 * saved は前回選んだ ID(無ければ null)。選んだ画像が一覧から消えていたら、選び直す。
 */
function chooseIdleImage(images, saved, random) {
  if (!images || images.length === 0) return null;
  const kept = saved === null || saved === undefined ? null : images.find((i) => i.id === saved);
  return kept || pickImage(images, random);
}

/** ウィジェット用のさぶろーの画像から、ランダムに1枚(random は 0 以上 1 未満) */
function pickImage(images, random) {
  if (!images || images.length === 0) return null;
  return images[Math.min(images.length - 1, Math.floor(random * images.length))];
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

/**
 * Parameter で選んだパネル(機能が宣言した名前と同じもの。例: 「食事」)。無ければ null(2026-12-13)。
 * パネルは機能専用の見た目(合計・棒・ボタン)で、ほかの項目は出さない。
 */
function pickPanel(panels, parameter) {
  return pickPanels(panels, parameter)[0] || null;
}

/**
 * Parameter に「+」でつないだパネルの名前(例: 「食事+筋トレ」)。書いた順に、見つかったものだけ(2026-12-20)。
 * 大・特大サイズでは上から順に並べる。ほかの大きさでは最初の1つだけ出す。
 */
function pickPanels(panels, parameter) {
  const names = (parameter || "")
    .split(/[+＋]/)
    .map((x) => x.trim())
    .filter((x) => x);
  if (names.length === 0 || !panels || panels.length === 0) return [];
  return names.map((name) => panels.find((x) => x.label === name)).filter((x) => x);
}

/** 棒の右端は目標の 125%(目標の位置に区切りを入れる。SABU6 の栄養サマリーと同じ) */
const GAUGE_MAX = 1.25;

/** 棒の塗り(0〜1。右端が目標の 125%)と、目標の位置(0〜1)。目標が無ければ null */
function gaugeLayout(value, goal) {
  if (!goal || goal <= 0) return null;
  const ratio = Math.min(GAUGE_MAX, Math.max(0, value / goal));
  return { fill: ratio / GAUGE_MAX, normal: Math.min(1, ratio) / GAUGE_MAX, goalAt: 1 / GAUGE_MAX };
}

/** ロック画面の時計の上の1行(機能が inline を返さなければ、合計から作る) */
function panelInline(panel) {
  if (panel.inline) return panel.inline;
  const t = panel.total;
  return t ? `${t.valueText}${t.goalText ? `/${t.goalText}` : ""}` : panel.label;
}

/** グラフの時間の幅: どの大きさでも、今の2時間前から24時間後まで(2026-12-02 ユーザー決定) */
function chartWindow(family, now) {
  return { from: now - 2 * HOUR, to: now + 24 * HOUR };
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

/** グラフの線の、時刻 t の値(前後の点を直線でつなぐ)。範囲の外なら null */
function valueAt(points, t) {
  for (let i = 1; i < points.length; i++) {
    const [t0, v0] = points[i - 1];
    const [t1, v1] = points[i];
    if (t0 <= t && t <= t1) return t1 === t0 ? v0 : v0 + ((v1 - v0) * (t - t0)) / (t1 - t0);
  }
  return null;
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

/** 日本時間の「09:40」(hh:mm。2026-12-03 ユーザー決定) */
function jstClock(t) {
  const d = new Date(t + JST);
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

/** 横並びの項目の、前回の時刻の行(例: 「前回 09:10」「起きた 11:10」)。経過を数えない項目は null */
function sinceLine(item) {
  const since = ms(item.since);
  return since === null ? null : `${item.sinceLabel || "前回"} ${jstClock(since)}`;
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
    chip: Color.dynamic(new Color("#000000", 0.06), new Color("#ffffff", 0.1)),
    rain: Color.dynamic(new Color("#1971c2"), new Color("#74c0fc")),
    background: Color.dynamic(new Color("#ffffff"), new Color("#1c1c1e")),
  };
}

/**
 * 絵(DrawContext)の中で使う色。Scriptable の公式の説明では、ダーク・ライトで変わる色(Color.dynamic)は DrawContext では使えず、
 * ウィジェットからは今がダークかどうかも分からない(2026-12-03 実機で、ダークモードの気温などが背景に溶けて確認)。
 * そこで絵の中は、明るい背景にも暗い背景にも読める中間の色だけを使う。
 */
function imagePalette() {
  return {
    ink: new Color("#76767c"),
    sub: new Color("#8e8e93"),
    rain: new Color("#3b8ee6"),
    faint: new Color("#8e8e93", 0.3),
    strong: new Color("#8e8e93", 0.9),
    box: new Color("#8e8e93", 0.16),
    highlight: new Color("#f5c518", 0.32),
    line: new Color("#e8890c"),
    // 色の帯やグラフの上に重ねる文字の下地(塗りつぶし)と文字。明るい背景でも暗い背景でも、下地と文字の差で読める
    chip: new Color("#3a3a3c", 0.9),
    chipText: Color.white(),
    chipWarn: new Color("#d9480f", 0.95),
  };
}

/** 塗りつぶした角丸の下地に文字を書く(グラフや色の帯の上で読めるように。2026-12-03 実機で灰色の文字が帯に溶けていた) */
function drawChip(ctx, text, x, cy, size, opts = {}) {
  const ip = imagePalette();
  const w = Math.max(size * 1.2, measure(text, size) + 10);
  const left = opts.align === "right" ? x - w : opts.align === "left" ? x : x - w / 2;
  const h = size * 1.32;
  ctx.setFillColor(opts.fill || ip.chip);
  const b = new Path();
  b.addRoundedRect(new Rect(left, cy - h / 2, w, h), 6, 6);
  ctx.addPath(b);
  ctx.fillPath();
  ctx.setFont(opts.bold ? Font.boldSystemFont(size) : Font.systemFont(size));
  ctx.setTextColor(opts.color || ip.chipText);
  ctx.setTextAlignedCenter();
  ctx.drawTextInRect(text, new Rect(left - 4, cy - size * 0.62, w + 8, size * 1.4));
  return { left, width: w, height: h };
}

/** 文字の幅のおおよそ(全角は1文字、半角は0.6文字。絵文字は1.2文字) */
function measure(text, size) {
  let w = 0;
  for (const ch of Array.from(text)) {
    const code = ch.codePointAt(0);
    // ダッシュ(「10–14」の –)は半角の幅。空白・「/」・「.」「,」は半角より狭い
    const narrow = code >= 0x2010 && code <= 0x2015;
    const thin = ch === " " || ch === "." || ch === "," ? 0.28 : ch === "/" ? 0.35 : 0.6;
    w += code > 0x2000 && !narrow ? (code > 0x1f000 || (code >= 0x2600 && code < 0x2800) ? 1.2 : 1) : code === 0xfe0f ? 0 : thin;
  }
  return w * size;
}

function addLabel(stack, text, font, color, lines) {
  const t = stack.addText(text);
  t.font = font;
  t.textColor = color;
  t.lineLimit = lines || 1;
  t.minimumScaleFactor = 0.6;
  return t;
}

/** 項目の本文(「2h 15m前」など。更新したときの値) */
function addMain(stack, item, font, color, now, withText = true) {
  return addLabel(stack, staticMain(item, now, withText), font, color);
}

/**
 * 押したときの URL。Safari で開く設定ならその画面の URL。それ以外(webapp:// やショートカット経由)は、
 * iPhone が webapp:// の後ろのパスを使わず、どこを押しても同じ画面になるので(2026-12-03 実機で確認)、
 * いったんこのスクリプトを開き(scriptable:///run/…)、SABU6 に「次に開く画面」を伝えてから SABU6 を開く(openFromWidget)。
 */
function itemUrl(data, path) {
  if (data.open.template.startsWith("https:")) return buildOpenUrl(data.open.template, data.open.host, path, data.open.shortcutName);
  return runUrl(scriptName(), path);
}

/** このスクリプトを、開く画面のパスを付けて動かす URL */
function runUrl(name, path) {
  return `scriptable:///run/${encodeURIComponent(name)}?sabu6open=${encodeURIComponent(path)}`;
}

/**
 * 外部のアプリのアイコンを押したときの URL。このスクリプトを動かし、そこからアプリのリンクを開く(openLinkFromWidget)。
 * アイコンにアプリのリンク(https)を直接付けると、押しても SABU6 のホームが開いた(2026-12-03 実機)。
 * 段ごとの scriptable:///run は実機で効いているので、同じ形にそろえる。
 */
function linkRunUrl(name, id) {
  return `scriptable:///run/${encodeURIComponent(name)}?sabu6link=${encodeURIComponent(id)}`;
}

function scriptName() {
  return typeof Script !== "undefined" && Script.name ? Script.name() : "SABU6";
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
    addLabel(row, `${warn ? WARN : ""}${item.label}`, Font.boldSystemFont(13), c.text);
    row.addSpacer(5);
    addMain(row, item, font, c.text, now, false);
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

/** 小サイズ: いちばん差し迫ったものを大きく出す(さぶろーを出すときは、呼ぶ側で renderCharacterFull を使う) */
function renderSmall(w, data, now) {
  const c = palette(false);
  const focus = pickFocus(data.items, now) || data.items[0];
  if (!focus) return renderMessage(w, "表示できる項目がありません", "small");
  const warn = effectiveLevel(focus, now) === "warn";
  const color = warn ? c.warn : c.text;
  w.url = itemUrl(data, focus.path);
  const f = focus.focus || { title: focus.label, sub: focus.sub };
  addLabel(w, `${warn ? `${WARN} ` : ""}${focus.icon ? `${focus.icon} ` : ""}${f.title}`, Font.boldSystemFont(14), color);
  w.addSpacer();
  const big = w.addStack();
  if (f.big) addLabel(big, f.big, Font.boldRoundedSystemFont(28), color);
  else addMain(big, focus, Font.boldRoundedSystemFont(28), color, now, false);
  w.addSpacer();
  if (f.sub) addLabel(w, f.sub, Font.systemFont(12), c.sub, 2);
}

/**
 * さぶろーを、ウィジェット全体に出す(注意になっている項目が無いとき。showsCharacter。小・中・大・特大。2026-12-02 ユーザー決定)。
 * 画像は、ウィジェット用に登録したもの(最大10枚)からランダムに1枚。無ければ、設定の「アイコン」のキャラクターを小さく出す。
 * 重ねて出すもの(名前と生後の日数、一言)は、開発者向け設定で試せる(data.overlay)。
 */
function renderCharacterFull(w, data, image, fallback, family) {
  w.url = itemUrl(data, "/");
  const overlay = data.overlay || "none";
  const lines = [];
  if (overlay !== "none" && data.headline.length > 0) lines.push([data.headline.join("・"), Font.boldSystemFont(family === "small" ? 12 : 14)]);
  if (overlay === "headline_line" && data.line) lines.push([data.line, Font.systemFont(family === "small" ? 10 : 12)]);
  if (image) {
    w.backgroundImage = image;
    w.addSpacer();
    for (const [text, font] of lines) {
      const t = addLabel(w, text, font, Color.white(), 3);
      t.shadowColor = new Color("#000000", 0.8);
      t.shadowRadius = 3;
      t.shadowOffset = new Point(0, 1);
    }
    return;
  }
  // ウィジェット用の画像がまだ無いとき: キャラクターの画像(あれば)と一言を真ん中に
  const c = palette(false);
  w.addSpacer();
  const row = w.addStack();
  row.layoutHorizontally();
  row.addSpacer();
  if (fallback) {
    const img = row.addImage(fallback);
    img.imageSize = new Size(64, 64);
    img.cornerRadius = 16;
  } else {
    addLabel(row, "SABU6", Font.boldRoundedSystemFont(18), c.text);
  }
  row.addSpacer();
  w.addSpacer(6);
  for (const [text, font] of lines) {
    const t = addLabel(w, text, font, c.text, 3);
    t.centerAlignText();
  }
  w.addSpacer();
}

/** 経過時間・残りを数える項目か(中・大サイズで横に並べる) */
function isTimer(item) {
  return !!(item.since || item.until);
}

/**
 * 中サイズ(2026-12-02 ユーザー決定。ぴよログのウィジェットを参考にした形):
 * - 上の段: 「名前 (生後 Mカ月 d日)」。基準の外の室温などは、右に注意の色で。
 * - 中の段: 経過時間の項目(ミルク・活動・おむつ)を横に3つ。経過・次の目安・今日の集計。それぞれ押すとその画面。
 * - 下の段: そのほかの項目(気圧)。同じ ID のグラフがあれば、今の気圧と小さなグラフ。
 */
function renderMedium(w, data, now, withMiniChart = true, fill = true) {
  const c = palette(false);
  w.url = itemUrl(data, "/");
  // 外部のアプリのアイコンは、中サイズは高さに余裕が無いので小さめ、大サイズは右上の空きに大きめ
  renderHeader(w, data, c, { font: 13, alert: 11, icon: fill ? 18 : 26 });
  w.addSpacer(4);
  renderColumns(w, data, data.items.filter(isTimer).slice(0, 3), now, c);
  // 中サイズは下の段を一番下へ。大サイズは詰めて並べる(2026-12-03 ユーザー決定)
  if (fill) w.addSpacer();
  else w.addSpacer(4);
  const info = data.items.find((i) => !isTimer(i));
  // 大サイズで大きなグラフを出すときは、グラフの見出しと重なるので出さない
  if (info && (fill || withMiniChart)) renderInfoRow(w, data, info, now, c, withMiniChart);
}

/**
 * 上の段。右の端に、外部のアプリを開くボタン(機能の headerLink のアイコン。押すとそのアプリ。2026-12-03 ユーザー要望)。
 * size は文字とアイコンの大きさ(中・大・特大で変える)。
 */
function renderHeader(w, data, c, size = { font: 13, alert: 11, icon: 0 }) {
  const head = w.addStack();
  head.layoutHorizontally();
  head.centerAlignContent();
  addLabel(head, (data.headline || []).join("・") || "SABU6", Font.semiboldSystemFont(size.font), c.text);
  head.addSpacer();
  if (size.alerts !== false && data.alerts.length > 0) addLabel(head, `${WARN} ${data.alerts[0].text}`, Font.semiboldSystemFont(size.alert), c.warn);
  if (size.icon > 0) {
    for (const { link, image } of data.linkImages || []) {
      head.addSpacer(Math.round(size.icon / 3));
      addLinkButton(head, link, image, size.icon, c);
    }
  }
}

/** 外部のアプリを開くボタン(アイコンの画像。読めなければ名前の文字)。押すと、そのアプリのリンクを開く */
function addLinkButton(stack, link, image, iconSize, c) {
  // 押し先は、ほかの段と同じく段(スタック)に付ける
  const button = stack.addStack();
  button.url = linkRunUrl(scriptName(), link.id);
  if (image) {
    const img = button.addImage(image);
    img.imageSize = new Size(iconSize, iconSize);
    img.cornerRadius = Math.round(iconSize * 0.225);
    return button;
  }
  button.setPadding(3, 8, 3, 8);
  button.cornerRadius = 8;
  button.backgroundColor = c.chip;
  addLabel(button, link.label, Font.semiboldSystemFont(Math.max(11, Math.round(iconSize * 0.45))), c.text);
  return button;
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

/** 集計の札(丸みのある四角で囲む。どの項目も同じ幅にそろえる。2026-12-03 ユーザー決定) */
function addChip(stack, text, c) {
  const line = stack.addStack();
  line.layoutHorizontally();
  line.addSpacer();
  const chip = line.addStack();
  chip.layoutHorizontally();
  chip.size = new Size(78, 14);
  chip.cornerRadius = 6;
  chip.backgroundColor = c.chip;
  chip.centerAlignContent();
  chip.addSpacer();
  addLabel(chip, text, Font.systemFont(10), c.text);
  chip.addSpacer();
  line.addSpacer();
}

/** 中の段: 横に並べた項目(絵文字つきの名前・経過・前回の量と次の目安・今日の集計)。3つを均等に、真ん中寄せで並べる */
function renderColumns(w, data, items, now, c) {
  const row = w.addStack();
  row.layoutHorizontally();
  // 3項目の下端をそろえる(2026-12-03 ユーザー決定)。行の少ない項目には空の行を足し、札の位置もそろえる
  row.bottomAlignContent();
  const linesOf = (item) => [sinceLine(item), [isTimer(item) ? item.text : null, item.sub].filter(Boolean).join("・")].filter(Boolean);
  const maxLines = Math.max(0, ...items.map((item) => linesOf(item).length));
  row.addSpacer();
  items.forEach((item, index) => {
    if (index > 0) row.addSpacer();
    const warn = effectiveLevel(item, now) === "warn";
    const color = warn ? c.warn : c.text;
    const col = row.addStack();
    col.layoutVertically();
    col.size = new Size(98, 0);
    col.url = itemUrl(data, item.path);
    addCentered(col, `${warn ? `${WARN} ` : ""}${item.icon ? `${item.icon} ` : ""}${item.label}`, Font.semiboldSystemFont(12), warn ? c.warn : c.sub);
    col.addSpacer(1);
    const main = col.addStack();
    main.layoutHorizontally();
    main.addSpacer();
    addMain(main, item, Font.semiboldRoundedSystemFont(17), color, now, false);
    main.addSpacer();
    // 前回の時刻(hh:mm)と、値(前回の量など)・次の目安(2026-12-03 ユーザー決定)。足りない行は空の行で埋める
    const lines = linesOf(item);
    for (let i = 0; i < maxLines; i++) addCentered(col, lines[i] || " ", Font.systemFont(11), c.sub);
    if (item.stats && item.stats.length > 0) {
      col.addSpacer(3);
      item.stats.forEach((stat, i) => {
        if (i > 0) col.addSpacer(2);
        addChip(col, `${stat.icon} ${stat.text}`, c);
      });
    }
  });
  row.addSpacer();
  if (items.length === 0) addLabel(row, "表示できる項目がありません", Font.systemFont(12), c.sub);
}

/** 下の段: 気圧など(同じ ID のグラフがあれば、今の気圧と小さなグラフ)。高さは抑える */
function renderInfoRow(w, data, item, now, c, withMiniChart) {
  const warn = effectiveLevel(item, now) === "warn";
  const row = w.addStack();
  row.layoutHorizontally();
  row.centerAlignContent();
  row.url = itemUrl(data, item.path);
  const chart = data.charts.find((ch) => ch.id === item.id);
  const icon = item.icon ? `${item.icon} ` : "";
  const head = `${warn ? `${WARN} ` : ""}${icon}${chart ? chart.title.split("・")[0] : item.label}`;
  addLabel(row, `${head}  ${[item.text, item.sub].filter(Boolean).join(" ")}`, Font.semiboldSystemFont(12), warn ? c.warn : c.text);
  row.addSpacer(6);
  const image = chart && withMiniChart ? drawChart(chart, chartWindow("medium", now), now, 360, 56, false, true) : null;
  if (image) {
    const img = row.addImage(image);
    img.imageSize = new Size(130, 20);
  } else {
    row.addSpacer();
  }
}

/** 大サイズ: 中サイズの内容(小さなグラフの代わりに、下に大きなグラフ) */
function renderLarge(w, data, now) {
  renderMedium(w, data, now, !data.charts[0], false);
  if (data.charts[0]) w.addSpacer(6);
  renderChartAndForecast(w, data, now, widgetInnerWidth("large"));
  w.addSpacer();
}

/**
 * 大サイズの下半分と、特大サイズの右半分: 気圧などのグラフと、予報の段。
 * 天気の段があれば、グラフを天気の欄にそろえ、時刻の行は天気の段と共有する。地点の名前はグラフの見出しの右に。
 * width は絵を置く幅(pt。分からなければ null)。
 */
function renderChartAndForecast(stack, data, now, width, titleSize = 12, chartHeight = 250) {
  const chart = data.charts[0];
  const forecast = data.forecasts && data.forecasts[0];
  const aligned = chart && forecast && forecast.slots.length > 0 ? alignedLayout(forecast, LARGE_CANVAS_W) : null;
  if (chart) renderChart(stack, chart, data, now, "large", false, aligned, aligned ? forecast.title : null, width, titleSize, chartHeight);
  if (forecast) {
    stack.addSpacer(aligned ? 2 : 6);
    renderForecast(stack, data, forecast, palette(false), !aligned, width);
  }
}

/**
 * 特大サイズ(iPad。2026-12-03 ユーザー要望): 大サイズと同じ内容を、横長の広さに合わせて左右に分けて大きく出す。
 * - 左: 上の段(名前と生後の日数)、経過時間の項目(ミルク・活動・おむつ)を縦に3段、
 *   左下に注意書き(室温など)と外部のアプリのアイコン(大きめ)。2026-12-03 ユーザー決定(右上から左下へ移した)。
 * - 右: 気圧のグラフと天気の段。右の幅と、ウィジェットの高さいっぱいに広げる(2026-12-03 ユーザー要望)。
 * iPad の特大は高さが大サイズの iPhone より低いので、上下に並べず左右に分ける。文字は高さに合わせて大きくする。
 */
function renderExtraLarge(w, data, now) {
  const c = palette(false);
  w.url = itemUrl(data, "/");
  const inner = widgetSize("extraLarge") || { width: 687, height: 318 };
  const s = Math.max(1, Math.min(1.25, inner.height / 318));
  const body = w.addStack();
  body.layoutHorizontally();
  body.topAlignContent();
  const gap = Math.round(16 * s);
  const leftW = Math.min(Math.round(280 * s), Math.round(inner.width * 0.44));
  const rightW = inner.width - leftW - gap;

  const left = body.addStack();
  left.layoutVertically();
  left.size = new Size(leftW, inner.height);
  renderHeader(left, data, c, { font: Math.round(16 * s), alert: 0, icon: 0, alerts: false });
  left.addSpacer(Math.round(8 * s));
  renderItemRows(left, data, data.items.filter(isTimer).slice(0, 3), now, c, s, leftW);
  left.addSpacer();
  renderBottomLeft(left, data, c, s);

  body.addSpacer(gap);
  const right = body.addStack();
  right.layoutVertically();
  right.size = new Size(rightW, inner.height);
  const forecast = data.forecasts && data.forecasts[0];
  if (data.charts[0] || forecast) {
    // グラフの高さは、天気の段と見出しを置いた残りの高さいっぱい(絵は幅 660 で描き、右の幅に縮める)
    const scale = rightW / LARGE_CANVAS_W;
    const titleH = Math.round(13 * s) + 8;
    const forecastH = forecast ? forecastCanvasHeight(forecast) * scale + 4 : 0;
    const chartH = Math.max(250, Math.floor((inner.height - titleH - forecastH - 6) / scale));
    renderChartAndForecast(right, data, now, rightW, Math.round(13 * s), chartH);
  } else {
    const info = data.items.find((i) => !isTimer(i));
    if (info) renderInfoRow(right, data, info, now, c, true);
  }
  right.addSpacer();
}

/** 特大サイズの左下: 外部のアプリのアイコン(大きめ)と、注意書き(室温など) */
function renderBottomLeft(stack, data, c, s) {
  const links = data.linkImages || [];
  if (links.length === 0 && data.alerts.length === 0) return;
  const row = stack.addStack();
  row.layoutHorizontally();
  row.centerAlignContent();
  links.forEach(({ link, image }, i) => {
    if (i > 0) row.addSpacer(Math.round(10 * s));
    addLinkButton(row, link, image, Math.round(64 * s), c);
  });
  if (data.alerts.length > 0) {
    if (links.length > 0) row.addSpacer(Math.round(12 * s));
    const notes = row.addStack();
    notes.layoutVertically();
    for (const alert of data.alerts.slice(0, 2)) addLabel(notes, `${WARN} ${alert.text}`, Font.semiboldSystemFont(Math.round(13 * s)), c.warn, 2);
  }
}

/** 特大サイズの左: 経過時間の項目を縦に並べる(1段に、名前と経過・前回と次の目安・今日の集計) */
function renderItemRows(stack, data, items, now, c, s, width) {
  if (items.length === 0) return addLabel(stack, "表示できる項目がありません", Font.systemFont(Math.round(13 * s)), c.sub);
  items.forEach((item, index) => {
    if (index > 0) stack.addSpacer(Math.round(10 * s));
    const warn = effectiveLevel(item, now) === "warn";
    const row = stack.addStack();
    row.layoutHorizontally();
    row.centerAlignContent();
    row.url = itemUrl(data, item.path);
    const head = row.addStack();
    head.layoutVertically();
    head.size = new Size(Math.round(width * 0.42), 0);
    addLabel(head, `${warn ? `${WARN} ` : ""}${item.icon ? `${item.icon} ` : ""}${item.label}`, Font.semiboldSystemFont(Math.round(14 * s)), warn ? c.warn : c.sub);
    addMain(head, item, Font.semiboldRoundedSystemFont(Math.round(24 * s)), warn ? c.warn : c.text, now, false);
    row.addSpacer(Math.round(6 * s));
    const detail = row.addStack();
    detail.layoutVertically();
    const lines = [sinceLine(item), [item.text, item.sub].filter(Boolean).join("・")].filter(Boolean);
    for (const line of lines) addLabel(detail, line, Font.systemFont(Math.round(13 * s)), c.sub);
    if (item.stats && item.stats.length > 0) {
      detail.addSpacer(Math.round(3 * s));
      const chips = detail.addStack();
      chips.layoutHorizontally();
      item.stats.forEach((stat, i) => {
        if (i > 0) chips.addSpacer(Math.round(4 * s));
        const chip = chips.addStack();
        chip.setPadding(2, 6, 2, 6);
        chip.cornerRadius = 6;
        chip.backgroundColor = c.chip;
        addLabel(chip, `${stat.icon} ${stat.text}`, Font.systemFont(Math.round(12 * s)), c.text);
      });
    }
  });
}

/**
 * 予報の段: 地点の名前と、1枚の絵(時間ごとの欄と、右に日ごとの欄)。
 * 文字を Scriptable の段で並べると、狭い欄で iOS が文字を縮めて大きさがばらつく(2026-12-03 実機で確認)ので、
 * 気圧のグラフと同じく絵として描き、どの欄も同じ大きさの文字にそろえる。
 */
function renderForecast(w, data, forecast, c, withTitle = true, width = widgetInnerWidth("large")) {
  if (withTitle && forecast.title) {
    addLabel(w, forecast.title, Font.semiboldSystemFont(11), c.sub);
    w.addSpacer(2);
  }
  const image = drawForecast(forecast);
  if (!image) return;
  const img = addFullWidthImage(w, image, image.size.width, image.size.height, width);
  img.url = itemUrl(data, forecast.path);
}

/** 大サイズの絵の幅(2倍の大きさで描き、ウィジェットの中の幅に合わせて縮める) */
const LARGE_CANVAS_W = 660;

/**
 * 予報の段の並び(天気の段と、大サイズの気圧のグラフで共通に使う)。
 * slotW は3時間の欄の幅、shift は欄の並びを左へずらす量(左端の文字を絵の左端に寄せ、左右の余白をそろえる)。
 */
function forecastLayout(forecast, width) {
  const dayW = 86;
  const gap = 8;
  const daysW = forecast.days.length * dayW + Math.max(0, forecast.days.length - 1) * gap;
  const slotsW = width - (daysW > 0 ? daysW + 12 : 0);
  const slotW = forecast.slots.length > 0 ? Math.min(66, slotsW / forecast.slots.length) : 0;
  const shift = Math.max(0, (slotW - 44) / 2);
  return { dayW, gap, daysW, slotW, shift };
}

/**
 * 大サイズの気圧のグラフを、天気の段にそろえる並び(2026-12-03 ユーザー決定)。
 * - グラフは天気の8欄の範囲だけ(plotW)。欄の真ん中が、その欄の時刻(例: 15時)になるように、左端と右端の時刻を決める。
 * - 右の日の欄の真上には、その日の気圧のまとめを置く(dayBoxes は日の欄と同じ位置)。
 */
function alignedLayout(forecast, width) {
  const { slotW, shift, dayW, gap, daysW } = forecastLayout(forecast, width);
  const first = forecast.slots[0].at;
  const at = (x) => first + ((x + shift) / slotW - 0.5) * 3 * HOUR;
  const plotW = Math.min(width, forecast.slots.length * slotW - shift);
  const dayBoxes = forecast.days.map((_, i) => ({ x: width - daysW + i * (dayW + gap), w: dayW }));
  return { from: at(0), to: at(plotW), plotW, dayBoxes };
}

/** 大サイズで alignedLayout の時刻の範囲だけを使う(テスト用の互換) */
function alignedRange(forecast, width) {
  const { from, to } = alignedLayout(forecast, width);
  return { from, to };
}

/**
 * iPad のウィジェットの大きさ(pt。Apple の HIG の表の「Canvas」の値)。
 * [画面の短い辺, 長い辺, 中の幅, 中の高さ(=小), 大の幅(=高さ), 特大の幅, 特大の高さ]。
 * 表には小さいほうの「Device」の値もあり、最初はそちらに合わせたが、実機の特大で右と下が大きく空いた(2026-12-03)ので、Canvas の値にした。
 */
const IPAD_WIDGETS = [
  [744, 1133, 305.5, 141, 305.5, 634.5, 305.5],
  [768, 1024, 305.5, 141, 305.5, 634.5, 305.5],
  [810, 1080, 320.5, 146, 320.5, 669, 320.5],
  [820, 1180, 342, 155, 342, 715.5, 342],
  [834, 1112, 327.5, 150, 327.5, 682, 327.5],
  [834, 1194, 342, 155, 342, 715.5, 342],
  [954, 1373, 350, 162, 350, 726, 350],
  [970, 1389, 350, 162, 350, 726, 350],
  [1024, 1366, 378.5, 170, 378.5, 795, 378.5],
  [1192, 1590, 412, 188, 412, 860, 412],
];

/** ウィジェットの外側の余白(buildWidget の setPadding と同じ) */
const WIDGET_PADDING = { x: 14, y: 12 };

/**
 * ウィジェットの中の大きさ(pt。外側の余白を除く)。Apple の HIG の大きさの表から、端末と画面の大きさで決める。分からなければ null。
 * 絵の幅をこれに合わせ、左右の余白をそろえる(2026-12-03 ユーザー要望)。iPhone は幅だけ(中・大は同じ幅)。
 */
function widgetSize(family) {
  if (typeof Device === "undefined") return null;
  const { width, height } = Device.screenSize();
  const w = Math.min(width, height);
  const h = Math.max(width, height);
  const pad = (ow, oh) => ({ width: Math.floor(ow - WIDGET_PADDING.x * 2), height: oh === null ? null : Math.floor(oh - WIDGET_PADDING.y * 2) });
  if (Device.isPad && Device.isPad()) {
    // 表に無い画面は、短い辺の近いものを使う
    const row = IPAD_WIDGETS.reduce((best, r) => (Math.abs(r[0] - w) + Math.abs(r[1] - h) < Math.abs(best[0] - w) + Math.abs(best[1] - h) ? r : best));
    if (family === "extraLarge") return pad(row[5], row[6]);
    if (family === "medium") return pad(row[2], row[3]);
    return pad(row[4], row[4]);
  }
  if (family === "extraLarge") return null;
  // iPhone: [中・大の幅, 小の幅(=高さ), 中の高さ, 大の高さ](Apple の HIG の表)
  const row =
    w >= 428
      ? [364, 170, 170, 382]
      : w >= 414
        ? h >= 896
          ? [360, 169, 169, 379]
          : [348, 159, 157, 357]
        : w >= 390
          ? [338, 158, 158, 354]
          : w >= 375
            ? h >= 812
              ? [329, 155, 155, 345]
              : [321, 148, 148, 324]
            : w >= 360
              ? [329, 155, 155, 345]
              : [292, 141, 141, 311];
  if (family === "small") return pad(row[1], row[1]);
  if (family === "medium") return pad(row[0], row[2]);
  return pad(row[0], row[3]);
}

/** ウィジェットの中の幅(pt)。分からなければ null */
function widgetInnerWidth(family = "large") {
  const size = widgetSize(family);
  return size ? size.width : null;
}

/** 絵を、ウィジェットの中の幅(または width)いっぱいに置く */
function addFullWidthImage(w, image, canvasW, canvasH, width = widgetInnerWidth("large")) {
  const img = w.addImage(image);
  img.resizable = true;
  if (width) img.imageSize = new Size(width, (width * canvasH) / canvasW);
  else img.applyFittingContentMode();
  return img;
}

const FORECAST_ROW_H = { label: 22, icon: 34, line: 24 };

function forecastLineCount(forecast) {
  return Math.max(0, ...forecast.slots.map((s) => s.lines.length), ...forecast.days.map((d) => d.lines.length));
}

/** 予報の段の絵の高さ(幅 660 のとき) */
function forecastCanvasHeight(forecast) {
  return FORECAST_ROW_H.label + FORECAST_ROW_H.icon + forecastLineCount(forecast) * FORECAST_ROW_H.line + 8;
}

/** 予報の段の絵(幅 660、2倍の大きさで描く) */
function drawForecast(forecast) {
  const lines = forecastLineCount(forecast);
  const width = LARGE_CANVAS_W;
  const rowH = FORECAST_ROW_H;
  const height = forecastCanvasHeight(forecast);
  const { dayW, gap, daysW, slotW, shift } = forecastLayout(forecast, width);
  const ctx = new DrawContext();
  ctx.size = new Size(width, height);
  ctx.opaque = false;
  ctx.respectScreenScale = true;
  ctx.setTextAlignedCenter();
  const { ink, sub, rain, box: boxColor, highlight } = imagePalette();
  const toneColor = (tone, past) => (past ? sub : tone === "rain" ? rain : tone === "sub" ? sub : ink);

  const drawCell = (x, w, label, icon, cellLines, past, current = false) => {
    let y = 2;
    ctx.setFont(current ? Font.boldSystemFont(18) : Font.systemFont(18));
    ctx.setTextColor(current ? ink : sub);
    ctx.drawTextInRect(label, new Rect(x, y, w, rowH.label));
    y += rowH.label;
    ctx.setFont(Font.systemFont(26));
    ctx.drawTextInRect(icon, new Rect(x, y, w, rowH.icon));
    y += rowH.icon;
    for (const line of cellLines) {
      ctx.setFont(line.tone === "main" ? Font.semiboldSystemFont(20) : Font.systemFont(18));
      ctx.setTextColor(toneColor(line.tone, past));
      ctx.drawTextInRect(line.text || "", new Rect(x, y, w, rowH.line));
      y += rowH.line;
    }
  };

  // 欄の中の文字は真ん中寄せなので、欄の並びを左へずらし、左端の文字を絵の左端に寄せる(forecastLayout の shift)
  forecast.slots.forEach((slot, i) => {
    const x = i * slotW - shift;
    if (slot.current) {
      // 今の時刻の欄は、薄い黄色の四角で囲んで目立たせる(2026-12-03 ユーザー要望)
      const left = Math.max(0, x + 2);
      ctx.setFillColor(highlight);
      const box = new Path();
      box.addRoundedRect(new Rect(left, 0, x + slotW - 2 - left, height), 14, 14);
      ctx.addPath(box);
      ctx.fillPath();
    }
    drawCell(x, slotW, slot.label, slot.icon, slot.lines, !!slot.past, !!slot.current);
  });
  forecast.days.forEach((day, i) => {
    const x = width - daysW + i * (dayW + gap);
    ctx.setFillColor(boxColor);
    const box = new Path();
    box.addRoundedRect(new Rect(x, 0, dayW, height), 14, 14);
    ctx.addPath(box);
    ctx.fillPath();
    drawCell(x, dayW, day.label, day.icon, day.lines, false);
  });
  return ctx.getImage();
}

/** グラフのウィジェット(Parameter にグラフの名前を書いたもの) */
function renderChart(w, chart, data, now, family, standalone, aligned = null, place = null, width = widgetInnerWidth("large"), titleSize = 12, alignedHeight = 250) {
  const accessory = family === "accessoryRectangular";
  const c = palette(accessory);
  const url = itemUrl(data, chart.path);
  if (standalone) w.url = url;
  const head = w.addStack();
  head.layoutHorizontally();
  head.centerAlignContent();
  if (!standalone) head.url = url;
  addLabel(head, chart.title, accessory ? Font.boldSystemFont(12) : Font.semiboldSystemFont(titleSize), c.text);
  if (place) {
    head.addSpacer(6);
    head.addSpacer();
    addLabel(head, place, Font.systemFont(titleSize - 2), c.sub);
  }
  w.addSpacer(accessory ? 2 : 4);
  // 大サイズで天気の欄にそろえるときは、天気の段と同じ幅の絵にし、時刻の行は出さない(天気の段の時刻と共有する)
  const size = aligned
    ? [LARGE_CANVAS_W, alignedHeight]
    : { small: [300, 220], accessoryRectangular: [320, 104], medium: [640, 230], large: [640, 227] }[family] || [640, 230];
  const image = drawChart(chart, aligned || chartWindow(family, now), now, size[0], size[1], accessory, false, aligned);
  if (!image) return addLabel(w, "グラフの値がありません", Font.systemFont(11), c.sub);
  if (accessory || family === "small") {
    const img = w.addImage(image);
    img.resizable = true;
    img.applyFittingContentMode();
    return;
  }
  // 押すと、そのグラフの機能の画面(2026-12-03 ユーザー決定)
  addFullWidthImage(w, image, size[0], size[1], width).url = url;
}

const BAND_COLORS = { 3: "#e8590c", 2: "#f59f00", 1: "#ffd43b", up: "#4dabf7" };

/**
 * グラフを描いた画像(1本の線、注意の帯、今の時刻の縦線、3時間ごとの薄い縦線と6時間ごとの目盛り、5hPa ごとの薄い点線)。
 * compact は中サイズの下の段に置く小さなグラフ(文字を出さない)。
 */
function drawChart(chart, range, now, width, height, accessory, compact = false, aligned = null) {
  const insideLabels = !!aligned;
  const points = chart.points.filter(([t]) => t >= range.from && t <= range.to);
  if (points.length < 2) return null;
  // 大サイズの日の欄も同じ縦軸で描くので、その日の値も含めて縦軸の範囲を決める
  const dayRanges = aligned && chart.days ? chart.days.filter((d) => d.from && d.to).slice(0, aligned.dayBoxes.length) : [];
  const scaleValues = points.map(([, v]) => v).concat(...dayRanges.map((d) => chart.points.filter(([t]) => t >= d.from && t <= d.to).map(([, v]) => v)));
  const { min, max } = valueRange(scaleValues);
  const pad = compact
    ? { left: 0, right: 0, top: 4, bottom: 4 }
    : accessory
      ? { left: 2, right: 0, top: 26, bottom: 30 }
      : aligned
        ? { left: 0, right: width - aligned.plotW, top: 22, bottom: 4 }
        : { left: 2, right: 44, top: 22, bottom: 28 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const x = (t) => pad.left + ((t - range.from) / (range.to - range.from)) * plotW;
  const y = (v) => pad.top + (1 - (v - min) / (max - min)) * plotH;
  const ctx = new DrawContext();
  ctx.size = new Size(width, height);
  ctx.opaque = false;
  ctx.respectScreenScale = true;
  const ip = imagePalette();
  const ink = accessory ? Color.white() : ip.ink;
  const faint = accessory ? new Color("#ffffff", 0.35) : ip.faint;
  const lineColor = accessory ? Color.white() : ip.line;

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
      if (accessory) {
        ctx.setTextColor(Color.white());
        ctx.setTextAlignedCenter();
        ctx.drawTextInRect(band.label, new Rect(x(from) - 20, 0, x(to) - x(from) + 40, 20));
      } else {
        // 帯の色で塗った下地に書く(黄色の文字は明るい背景で読めないため。2026-12-03)。濃い色だけ白い文字
        const cx = Math.max(x(from), Math.min(x(to), (x(from) + x(to)) / 2));
        drawChip(ctx, band.label, cx, pad.top / 2, fontSize - 2, { bold: true, fill: new Color(color), color: band.strength === 3 && !band.up ? Color.white() : new Color("#1c1c1e") });
      }
    }
  }

  // 5hPa ごと(末尾が5か0)の、薄い点線の横線(2026-12-03 ユーザー決定。小さなグラフは出さない)
  if (!compact) {
    ctx.setFillColor(faint);
    for (let v = Math.ceil(min / 5) * 5; v <= max; v += 5) {
      if (v === min || v === max) continue;
      for (let px = pad.left; px < pad.left + plotW; px += 8) ctx.fillRect(new Rect(px, y(v) - 1, 3, 2));
    }
  }

  // 3時間ごとの薄い縦線(2026-12-03 ユーザー決定)と、6時間ごとの目盛り(0時は日付)
  ctx.setFont(Font.systemFont(fontSize));
  ctx.setTextColor(ink);
  ctx.setTextAlignedCenter();
  const firstTick = Math.ceil((range.from + JST) / (3 * HOUR)) * 3 * HOUR - JST;
  for (let t = firstTick; t <= range.to; t += 3 * HOUR) {
    const h = jstHour(t);
    // 日付の変わる0時の線は、少し太く濃くして区切りが分かるように
    ctx.setFillColor(h === 0 ? (accessory ? ink : ip.strong) : faint);
    ctx.fillRect(new Rect(x(t) - (h === 0 ? 1 : 0), pad.top, h === 0 ? 2 : 1, plotH));
    ctx.setFillColor(faint);
    // 文字は3時間ごと(0時は日付。2026-12-03 ユーザー決定)。ロック画面は狭いので12時間ごと。小さなグラフは文字を出さない
    const nearNow = Math.abs(t - now) < 1.5 * HOUR;
    if (!compact && !aligned && !nearNow && x(t) > 16 && x(t) < pad.left + plotW - 16 && (!accessory || h % 12 === 0)) {
      ctx.drawTextInRect(h === 0 ? jstDay(t) : `${h}時`, new Rect(x(t) - 40, height - pad.bottom + 4, 80, fontSize + 6));
    }
  }

  // 縦軸(上と下の値。上の値のすぐ下に単位。ロック画面と小さなグラフは狭いので出さない)。
  // 文字は絵の右端にそろえる(右の余白を空けない。2026-12-03 ユーザー要望)。グラフの中に置くときは、塗りつぶした下地に白い文字で
  // (2026-12-03 実機で、灰色の文字が色の帯に溶けて読めなかった)
  if (!accessory && !compact) {
    const right = insideLabels ? pad.left + plotW - 3 : width;
    // 文字の上下が絵の外に出て切れないよう、中心を絵の中に収める(2026-12-03 実機で一番下の値が切れていた)
    const label = (text, cy, size) => {
      const c = Math.max(size * 0.7 + 1, Math.min(height - size * 0.7 - 1, cy));
      if (insideLabels) {
        drawChip(ctx, text, right, c, size, { align: "right" });
        return;
      }
      ctx.setFont(Font.systemFont(size));
      ctx.setTextAlignedRight();
      ctx.setTextColor(ink);
      ctx.drawTextInRect(text, new Rect(right - 120, c - size * 0.62, 119, size * 1.4));
    };
    label(String(max), pad.top + fontSize * 0.2, fontSize);
    label(chart.unit || "", pad.top + fontSize * 1.6, fontSize - 3);
    label(String(min), pad.top + plotH - fontSize * 0.2, fontSize);
    // 点線の横線の値(上下の値より小さい文字で。2026-12-03 ユーザー決定)。上下の値・単位と重なるものは出さない
    const small = fontSize - 2;
    for (let v = Math.ceil(min / 5) * 5; v <= max; v += 5) {
      const ly = y(v);
      if (ly < pad.top + fontSize * 2.3 + small || ly > pad.top + plotH - fontSize - small) continue;
      label(String(v), ly, small);
    }
    ctx.setFont(Font.systemFont(fontSize));
    ctx.setTextAlignedCenter();
  }

  // 線
  const path = new Path();
  path.addLines(points.map(([t, v]) => new Point(x(t), y(v))));
  ctx.addPath(path);
  ctx.setStrokeColor(lineColor);
  ctx.setLineWidth(accessory ? 4 : compact ? 4 : 3.5);
  ctx.strokePath();

  // 今の時刻: 赤い縦線と、線の上の点、上に「今」(分かりやすくした。2026-12-02 ユーザー要望)
  if (now >= range.from && now <= range.to) {
    const nowColor = accessory ? Color.white() : new Color("#e03131");
    ctx.setFillColor(nowColor);
    ctx.fillRect(new Rect(x(now) - 1.5, pad.top, 3, plotH));
    const value = valueAt(points, now);
    if (value !== null) {
      const r = compact ? 6 : 8;
      ctx.fillEllipse(new Rect(x(now) - r, y(value) - r, r * 2, r * 2));
    }
    if (!compact && !aligned) {
      ctx.setFont(Font.boldSystemFont(fontSize));
      ctx.setTextColor(nowColor);
      ctx.setTextAlignedCenter();
      ctx.drawTextInRect("今", new Rect(x(now) - 30, height - pad.bottom + 4, 60, fontSize + 6));
    }
  }

  // 大サイズ: 右の日の欄の真上に、その日の気圧(2026-12-03 ユーザー決定)。
  // 1日を欄の幅に縮めた小さなグラフを、左のグラフと同じ縦軸・同じ帯の色で描き、上にその日の段階と始まりの時刻を重ねる
  if (aligned && chart.days) {
    chart.days.slice(0, aligned.dayBoxes.length).forEach((day, i) => {
      const box = aligned.dayBoxes[i];
      ctx.setFillColor(ip.box);
      const p = new Path();
      p.addRoundedRect(new Rect(box.x, pad.top, box.w, plotH), 14, 14);
      ctx.addPath(p);
      ctx.fillPath();
      if (day.from && day.to) {
        const bx = (t) => box.x + ((t - day.from) / (day.to - day.from)) * box.w;
        for (const band of chart.bands) {
          const f = Math.max(band.from, day.from);
          const t2 = Math.min(band.to, day.to);
          if (t2 <= f) continue;
          ctx.setFillColor(new Color(band.up ? BAND_COLORS.up : BAND_COLORS[band.strength], 0.35));
          ctx.fillRect(new Rect(bx(f), pad.top, bx(t2) - bx(f), plotH));
        }
        const dayPoints = chart.points.filter(([t]) => t >= day.from && t <= day.to);
        if (dayPoints.length >= 2) {
          const dp = new Path();
          dp.addLines(dayPoints.map(([t, v]) => new Point(bx(t), y(v))));
          ctx.addPath(dp);
          ctx.setStrokeColor(lineColor);
          ctx.setLineWidth(3);
          ctx.strokePath();
        }
      }
      // その日の段階と時刻は、塗りつぶした下地に書く(色の帯の上でも読めるように)。
      // 線にかぶらないよう、その日の線が上半分にあれば下に、下半分にあれば上に置く
      const values = chart.points.filter(([t]) => day.from && t >= day.from && t <= day.to).map(([, v]) => y(v));
      const mean = values.length ? values.reduce((a, b) => a + b, 0) / values.length : pad.top + plotH;
      const atBottom = mean < pad.top + plotH / 2;
      const rowH = 26;
      const lines = day.lines.filter((l) => l.text);
      let cy = atBottom ? pad.top + plotH - 6 - rowH * (lines.length - 0.5) : pad.top + 6 + rowH / 2;
      for (const line of lines) {
        const warn = line.tone === "warn";
        const size = line.tone === "sub" ? 15 : 17;
        drawChip(ctx, line.text, box.x + box.w / 2, cy, size, { bold: line.tone !== "sub", fill: warn ? ip.chipWarn : ip.chip });
        cy += rowH;
      }
    });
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

/** さぶろーを出している間に使う画像の ID(無ければ null) */
function readIdleChoice() {
  const { fm, dir } = files();
  const file = fm.joinPath(dir, IDLE_CHOICE_FILE);
  if (!fm.fileExists(file)) return null;
  try {
    return JSON.parse(fm.readString(file)).id;
  } catch (e) {
    return null;
  }
}

/** さぶろーを出さない表示に戻ったら、選んだ画像を忘れる(次に出すときは選び直す) */
function clearIdleChoice() {
  const { fm, dir } = files();
  const file = fm.joinPath(dir, IDLE_CHOICE_FILE);
  if (fm.fileExists(file)) fm.remove(file);
}

/** ウィジェット用のさぶろーの画像(ID ごとに保存して使い回す。一覧から消えた画像のファイルは消す) */
async function loadWidgetImage(origin, key, data) {
  const chosen = chooseIdleImage(data.images, readIdleChoice(), Math.random());
  if (!chosen) return null;
  const { fm, dir } = files();
  const keep = new Set(data.images.map((i) => `${IMAGE_PREFIX}${i.id}`));
  for (const name of fm.listContents(dir)) {
    if (name.startsWith(IMAGE_PREFIX) && !keep.has(name)) fm.remove(fm.joinPath(dir, name));
  }
  fm.writeString(fm.joinPath(dir, IDLE_CHOICE_FILE), JSON.stringify({ id: chosen.id }));
  const file = fm.joinPath(dir, `${IMAGE_PREFIX}${chosen.id}`);
  if (fm.fileExists(file)) return Image.fromFile(file);
  try {
    const r = new Request(`${origin}/api/widget/image/${chosen.id}`);
    r.headers = { Authorization: `Bearer ${key}`, "User-Agent": "SABU6-Widget" };
    r.timeoutInterval = 20;
    const bytes = await r.load();
    if (r.response.statusCode !== 200) return null;
    fm.write(file, bytes);
    return Image.fromData(bytes);
  } catch (e) {
    return null;
  }
}

/** 短い文字の目印(URL ごとにファイルを分けるため) */
function hashText(text) {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

/**
 * 外部のアプリを開くボタンのアイコン(版ごと・URL ごとに保存して使い回す。古いものは消す)。
 * 設定で登録した画像は SABU6 から(合言葉が必要)、無ければ機能が宣言した https の画像を直接読む。
 */
async function loadLinkIcon(origin, key, link) {
  if (!link.icon) return null;
  const stored = link.icon.version !== undefined;
  const { fm, dir } = files();
  const prefix = `${LINK_PREFIX}${link.id}-`;
  const file = fm.joinPath(dir, `${prefix}${stored ? `v${link.icon.version}` : `u${hashText(link.icon.url)}`}`);
  if (fm.fileExists(file)) return Image.fromFile(file);
  try {
    const r = new Request(stored ? `${origin}/api/widget/link-icon/${encodeURIComponent(link.id)}` : link.icon.url);
    if (stored) r.headers = { Authorization: `Bearer ${key}`, "User-Agent": "SABU6-Widget" };
    r.timeoutInterval = 15;
    const bytes = await r.load();
    if (r.response.statusCode !== 200) return null;
    for (const name of fm.listContents(dir)) {
      if (name.startsWith(prefix)) fm.remove(fm.joinPath(dir, name));
    }
    fm.write(file, bytes);
    return Image.fromData(bytes);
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
  if (isButtonsParameter(parameter)) {
    // 小サイズとロック画面は、押し先を1つしか持てないので、ボタンを置けない
    if (accessory || family === "small") renderMessage(w, "ボタンは、ホーム画面の中・大で使えます", family);
    else renderButtons(w, data, family || "medium");
    // ボタンは押したときにしか値を使わないので、更新は控えめに
    w.refreshAfterDate = new Date(now + HOUR);
    return w;
  }
  const picked = pickPanels(data.panels, parameter);
  const panel = picked[0] || null;
  const chart = panel ? null : pickChart(data.charts, parameter);
  if (picked.length > 1 && (family === "large" || family === "extraLarge")) {
    renderPanelStack(w, picked, data, family);
  } else if (panel) {
    renderPanelFor(w, panel, data, family || "medium");
  } else if (chart) {
    renderChart(w, chart, data, now, family || "medium", true);
  } else if (family === "accessoryRectangular") {
    renderAccessoryRectangular(w, data, now);
  } else if (family === "accessoryInline") {
    renderAccessoryInline(w, data, now);
  } else if (family === "accessoryCircular") {
    renderAccessoryCircular(w, data, now);
  } else if (showsCharacter(data, now, parameter)) {
    const image = await loadWidgetImage(origin, key, data);
    renderCharacterFull(w, data, image, image ? null : await loadCharacter(origin, key, data), family || "medium");
  } else if (family === "small") {
    clearIdleChoice();
    renderSmall(w, data, now);
  } else {
    clearIdleChoice();
    // 中・大・特大は、上の段の右に外部のアプリのアイコンを出す(先に読んでおく)
    data.linkImages = await Promise.all((data.links || []).slice(0, 2).map(async (link) => ({ link, image: await loadLinkIcon(origin, key, link) })));
    if (family === "extraLarge") renderExtraLarge(w, data, now);
    else if (family === "large") renderLarge(w, data, now);
    else renderMedium(w, data, now);
  }
  // 通信できずに前回の値を出しているときは、その時刻を添える
  if (now - result.savedAt > STALE_MS && !accessory) {
    w.addSpacer(2);
    addLabel(w, `${jstClock(result.savedAt)} 時点`, Font.systemFont(9), palette(false).sub);
  }
  w.refreshAfterDate = new Date(nextRefresh(data, now));
  return w;
}

// ---- パネル(Parameter に機能のパネルの名前。例: 食事。2026-12-13) ----

/** 一言の色(達成は緑、注意は赤、ふつうは薄い文字) */
function toneColor(tone, c) {
  if (tone === "ok") return Color.dynamic(new Color("#2b8a3e"), new Color("#69db7c"));
  if (tone === "warn") return Color.dynamic(new Color("#c92a2a"), new Color("#ff6b6b"));
  return c.sub;
}

/**
 * 棒の絵(目標の位置に区切り、目標を超えた分は赤)。accessory なら白だけで描く(ロック画面は色が付かないため)。
 * 絵の中ではダーク・ライトで変わる色が使えないので、どちらの背景でも読める色にする(imagePalette と同じ考え)。
 */
function drawGauge(gauge, width, height, accessory) {
  const scale = 3;
  const W = Math.max(1, Math.round(width * scale));
  const H = Math.max(1, Math.round(height * scale));
  const ctx = new DrawContext();
  ctx.size = new Size(W, H);
  ctx.opaque = false;
  ctx.respectScreenScale = false;
  const r = H / 2;
  const rounded = (x, w, color) => {
    if (w <= 0) return;
    const p = new Path();
    p.addRoundedRect(new Rect(x, 0, w, H), r, r);
    ctx.addPath(p);
    ctx.setFillColor(color);
    ctx.fillPath();
  };
  rounded(0, W, accessory ? new Color("#ffffff", 0.25) : new Color("#8e8e93", 0.25));
  const g = gaugeLayout(gauge.value, gauge.goal);
  if (g) {
    rounded(0, Math.max(H, W * g.fill), accessory ? Color.white() : new Color(gauge.color || "#8e8e93"));
    if (g.fill > g.normal) {
      // 目標を超えた分(ロック画面は白のまま。区切りで分かる)
      ctx.setFillColor(accessory ? Color.white() : new Color("#e03131"));
      ctx.fillRect(new Rect(W * g.normal, 0, W * (g.fill - g.normal), H));
    }
    ctx.setFillColor(accessory ? new Color("#000000", 0.6) : new Color("#8e8e93", 0.9));
    ctx.fillRect(new Rect(W * g.goalAt - scale / 2, 0, scale, H));
  }
  return ctx.getImage();
}

function addGaugeImage(stack, gauge, width, height, accessory) {
  const img = stack.addImage(drawGauge(gauge, width, height, accessory));
  img.resizable = true;
  img.imageSize = new Size(width, height);
  return img;
}

/** 「93.7 / 182.0g」(値は太く、目標は小さく) */
function addGaugeValue(stack, gauge, size, c) {
  addLabel(stack, gauge.valueText, Font.boldRoundedSystemFont(size), c.text);
  if (gauge.goalText) addLabel(stack, ` / ${gauge.goalText}`, Font.systemFont(Math.round(size * 0.68)), c.sub);
}

/** ボタンの絵(SF Symbols)。無い名前なら null */
function symbolImage(name, size) {
  if (typeof SFSymbol === "undefined") return null;
  const sym = SFSymbol.named(name);
  if (!sym) return null;
  sym.applyFont(Font.systemFont(size));
  return sym.image;
}

/**
 * パネル(中・大): 上の段に合計(「1,234 / 2,100kcal」と一言)、その下に棒を横に並べた枠(カロミルのウィジェットと同じ形)、
 * 下の段にボタン。押すと、枠と上の段はパネルの画面、ボタンはそのボタンの画面を開く。
 */
function renderPanel(w, panel, data, family, box) {
  const c = palette(false);
  // box: 大サイズにパネルを重ねるときの、1つ分の大きさ(中サイズと同じ見た目で描く。tall ならボタンを高く)
  const inner = box || widgetSize(family) || { width: 310, height: family === "large" ? 330 : 134 };
  const large = !box && (family === "large" || family === "extraLarge");
  const tall = large || !!(box && box.tall);
  // 大サイズに重ねたとき(stacked)は、上の段のボタンを出さない(2026-12-20 ユーザー決定「記録するボタンは不要。
  // 部位を押せば今日の記録」)。小さな枠は、横に広い枠を2列に並べ、絵を付ける(wide。2026-12-21)
  const stacked = !!(box && box.stacked);
  w.url = itemUrl(data, panel.path);
  const headerButtons = panel.buttonStyle === "header" && !stacked ? (panel.buttons || []).slice(0, 3) : [];
  // 残りの高さ(小さな枠の大きさを決めるのに使う)
  let rest = inner.height;
  // 大サイズに重ねたときだけ、領域の端に1行(期・体重の変化・大会。2026-12-21)。
  // ほかの領域の側に置く(いちばん上の領域なら下端、ほかは上端)。どちらの順に重ねても、領域の間に来る(2026-12-21 ユーザー決定「真ん中の文字はそのまま」)
  const caption = stacked && hasCaptionRow(panel) ? (box.captionAt === "bottom" ? "bottom" : "top") : null;
  if (caption) rest -= captionHeight(panel, inner.width) + CAPTION_GAP;
  if (caption === "top") {
    renderCaptionRow(w, panel, inner.width, c);
    w.addSpacer(CAPTION_GAP);
  }
  if (headerButtons.length > 0) {
    const headerH = tall ? HEADER_H_TALL : HEADER_H;
    renderHeaderButtons(w, panel, data, headerButtons, inner.width, headerH, c);
    w.addSpacer(HEADER_GAP);
    rest -= headerH + HEADER_GAP;
  }
  const total = panel.total;
  if (total) {
    const head = w.addStack();
    head.layoutHorizontally();
    head.bottomAlignContent();
    if (panel.title) {
      addLabel(head, panel.title, Font.semiboldSystemFont(large ? 13 : 12), c.sub);
      head.addSpacer(6);
    }
    addGaugeValue(head, total, large ? 28 : 24, c);
    if (!total.goalText) addLabel(head, ` ${total.label}`, Font.systemFont(12), c.sub);
    head.addSpacer();
    if (total.note) addLabel(head, total.note, Font.semiboldSystemFont(large ? 14 : 13), toneColor(total.tone, c));
    if (total.goal) {
      w.addSpacer(3);
      addGaugeImage(w, total, inner.width, 5, false);
    }
    w.addSpacer(large ? 10 : 5);
  }
  // 棒が4本以上なら、小さな枠を4列に並べる(2026-12-19。筋トレの部位)。枠ごとに押し先を持てる
  let gridH = null;
  let gridSpare = null;
  if ((panel.gauges || []).length > 3) {
    // 下の段のボタン(高さ 44 ほど)や合計の段があれば、その分を引く
    const rowButtons = panel.buttonStyle !== "header" && (panel.buttons || []).length > 0;
    const height = rest - (rowButtons ? (large ? 64 : 44) + 5 : 0) - (total ? (large ? 54 : 40) : 0);
    gridH = renderGaugeGrid(w, panel, data, inner.width, height, c, stacked);
    gridSpare = Math.max(0, height - gridH);
  }
  if (caption === "bottom") {
    // 枠の下の空きは、1行の上に回す(1行は次の領域の側に寄せる)。
    // 伸びる余白は使わない(iPhone では最低 8pt ほど取られ、領域からはみ出して上が切れたため。2026-12-21)
    w.addSpacer(CAPTION_GAP + (gridSpare ?? 0));
    renderCaptionRow(w, panel, inner.width, c);
  }
  // 棒を並べた枠。1段目に見出しと値(大きく)、棒、2段目に目標(小さく)と一言
  const gauges = (panel.gauges || []).length > 3 ? [] : (panel.gauges || []).slice(0, 3);
  if (gauges.length > 0) {
    const card = w.addStack();
    card.layoutHorizontally();
    card.backgroundColor = c.chip;
    card.cornerRadius = 12;
    const padX = 9;
    card.setPadding(large ? 10 : 6, padX, large ? 10 : 5, padX);
    const gap = 10;
    const colW = Math.floor((inner.width - padX * 2 - gap * (gauges.length - 1)) / gauges.length);
    gauges.forEach((g, i) => {
      if (i > 0) card.addSpacer(gap);
      const col = card.addStack();
      col.layoutVertically();
      col.size = new Size(colW, 0);
      const top = col.addStack();
      top.layoutHorizontally();
      top.bottomAlignContent();
      addLabel(top, g.label, Font.heavySystemFont(large ? 18 : 16), c.text);
      top.addSpacer();
      addLabel(top, g.valueText, Font.boldRoundedSystemFont(large ? 21 : 18), c.text);
      col.addSpacer(2);
      if (g.goal) addGaugeImage(col, g, colW, 6, false);
      if (g.goalText || g.note) {
        col.addSpacer(2);
        const bottom = col.addStack();
        bottom.layoutHorizontally();
        if (g.goalText) addLabel(bottom, `/ ${g.goalText}`, Font.systemFont(10), c.sub);
        bottom.addSpacer();
        if (g.note) addLabel(bottom, g.note, Font.semiboldSystemFont(10), toneColor(g.tone, c));
      }
    });
  }
  if (panel.message) {
    w.addSpacer(3);
    addLabel(w, panel.message, Font.systemFont(10), c.sub, 2);
  }
  // ボタン(6つまで。横一列)。中サイズは、残りの高さいっぱいに広げる(高さを決めず、中の伸びる余白で広がる)
  const buttons = panel.buttonStyle === "header" ? [] : (panel.buttons || []).slice(0, 6);
  if (buttons.length > 0) {
    if (large) w.addSpacer();
    else w.addSpacer(5);
    const row = w.addStack();
    row.layoutHorizontally();
    const gap = 6;
    const cellW = Math.floor((inner.width - gap * (buttons.length - 1)) / buttons.length);
    const done = Color.dynamic(new Color("#2f9e44"), new Color("#69db7c"));
    const iconSize = large ? 26 : 20;
    buttons.forEach((b, i) => {
      if (i > 0) row.addSpacer(gap);
      const cell = row.addStack();
      cell.size = new Size(cellW, large ? 64 : 0);
      cell.layoutVertically();
      cell.centerAlignContent();
      cell.cornerRadius = 10;
      cell.backgroundColor = c.chip;
      cell.url = itemUrl(data, b.path);
      const color = b.done ? done : c.sub;
      cell.addSpacer();
      const line = cell.addStack();
      line.layoutHorizontally();
      line.addSpacer();
      const image = symbolImage(b.icon, iconSize - 2);
      if (image) {
        const img = line.addImage(image);
        img.imageSize = new Size(iconSize, iconSize);
        img.tintColor = color;
      } else {
        addLabel(line, b.label, Font.semiboldSystemFont(11), b.done ? done : c.text);
      }
      line.addSpacer();
      const caption = image ? b.caption || (large ? b.label : null) : null;
      if (caption) {
        cell.addSpacer(2);
        const name = cell.addStack();
        name.layoutHorizontally();
        name.addSpacer();
        addLabel(name, caption, Font.semiboldSystemFont(large ? 12 : 11), color);
        name.addSpacer();
      }
      cell.addSpacer();
    });
  } else if (stacked && gridH !== null) {
    // 重ねた領域の小さな枠の下は、決まった長さの余白(伸びる余白は iPhone で最低 8pt ほど取られ、はみ出すため。2026-12-21)
    if (caption !== "bottom" && gridSpare > 0) w.addSpacer(gridSpare);
  } else {
    w.addSpacer();
  }
}

/**
 * 上の段(ボタンを小さく出すとき)の高さと、その下の余白。
 * 大サイズ(パネルを重ねたときも)はボタンを高くする(2026-12-20 ユーザーの指摘「低くて押しづらい」)
 */
const HEADER_H = 24;
const HEADER_H_TALL = 34;
const HEADER_GAP = 4;

/**
 * 上の段: 左に見出し(panel.title。無ければ出さない)、右にボタン(絵と名前のカプセル。2026-12-19)。
 * 済んだボタン(done)は緑の文字。
 */
function renderHeaderButtons(w, panel, data, buttons, width, height, c) {
  const tall = height >= HEADER_H_TALL;
  const row = w.addStack();
  row.layoutHorizontally();
  row.centerAlignContent();
  row.size = new Size(width, height);
  // 見出しが無ければ、ボタンを横いっぱいに並べる(片側だけ空くと落ち着かないため。2026-12-20)
  const wide = !panel.title;
  if (panel.title) {
    addLabel(row, panel.title, Font.semiboldSystemFont(tall ? 13 : 12), c.sub);
    row.addSpacer();
  }
  const done = Color.dynamic(new Color("#2f9e44"), new Color("#69db7c"));
  const fontSize = tall ? 16 : 14;
  const gap = 8;
  const wideW = Math.floor((width - gap * (buttons.length - 1)) / buttons.length);
  buttons.forEach((b, i) => {
    if (i > 0) row.addSpacer(gap);
    const pill = row.addStack();
    pill.layoutHorizontally();
    pill.centerAlignContent();
    pill.backgroundColor = c.chip;
    pill.cornerRadius = height / 2;
    pill.size = new Size(wide ? wideW : 0, height);
    if (wide) pill.addSpacer();
    else pill.setPadding(0, tall ? 16 : 11, 0, tall ? 18 : 13);
    pill.url = itemUrl(data, b.path);
    const color = b.done ? done : c.text;
    const image = symbolImage(b.icon, fontSize);
    if (image) {
      const img = pill.addImage(image);
      img.imageSize = new Size(fontSize + 2, fontSize + 2);
      img.tintColor = b.done ? done : c.sub;
      pill.addSpacer(tall ? 6 : 4);
    }
    addLabel(pill, b.caption || b.label, Font.semiboldSystemFont(fontSize), color);
    if (wide) pill.addSpacer();
  });
}

/**
 * 大・特大サイズに、パネルを上から順に重ねる(Parameter「食事+筋トレ」。2026-12-20 ユーザー依頼「中サイズの2つを単純に足し合わせる」)。
 * 小さな枠のパネル(棒が4本以上)は残りの高さを分け合い、ほかのパネルは中サイズと同じ高さ(少し余裕を足す)。
 * 中身は中サイズと同じ見た目で、ボタンだけ高くする。
 */
function renderPanelStack(w, panels, data, family) {
  const list = panels.slice(0, 3);
  const inner = widgetSize(family) || { width: 310, height: 330 };
  const medium = widgetSize("medium") || { width: 310, height: 134 };
  const gap = 10;
  const isGrid = (p) => (p.gauges || []).length > 3;
  const grids = list.filter(isGrid).length;
  // 中サイズと同じ高さ(少し余裕)に、上の1行の分を足す
  const fixedH = (p) => medium.height + 4 + (hasCaptionRow(p) ? captionHeight(p, inner.width) + CAPTION_GAP : 0);
  const free = inner.height - gap * (list.length - 1);
  const fixedSum = list.filter((p) => !isGrid(p)).reduce((sum, p) => sum + fixedH(p), 0);
  const heights = list.map((p) => (grids === 0 ? Math.floor(free / list.length) : isGrid(p) ? Math.floor((free - fixedSum) / grids) : fixedH(p)));
  // 領域の間(すき間)を押したときは、いちばん上のパネルの画面
  w.url = itemUrl(data, list[0].path);
  list.forEach((p, i) => {
    if (i > 0) w.addSpacer(gap);
    // 領域ごとに押し先を持つ(押すと、そのパネルの機能の画面。部位の枠やボタンは、それぞれの押し先)
    const section = w.addStack();
    section.layoutVertically();
    section.size = new Size(inner.width, heights[i]);
    // 上の1行は、ほかの領域の側に(いちばん上の領域なら下端)
    const captionAt = i === 0 && list.length > 1 ? "bottom" : "top";
    renderPanel(section, p, data, family, { width: inner.width, height: heights[i], tall: true, stacked: true, captionAt });
  });
}

/** 大サイズに重ねたときの、領域の上の1行(2行)の下の余白(2026-12-21) */
const CAPTION_GAP = 5;
/** iPhone の文字は、measure の見積もりより少し広い(実機で切れたため。2026-12-21) */
const CAPTION_WIDE = 1.12;

function hasCaptionRow(panel) {
  return !!panel.caption;
}

/**
 * 上の1行の形(2026-12-21 ユーザーの指摘「切れている。文字が小さい」)。
 * 両側の線(14pt 以上)を残して 12.5pt 以上で1行に入れば1行(13pt まで)。入らなければ、最後の「・」で2行に分ける(小さな1行より読みやすい)。
 * 12pt で入らない行は「@場所」を次の行に送る(3行)。どの行も 11pt 以上なら同じ大きさ、そうでなければ行ごと
 */
function captionLayout(caption, width) {
  const room = width - (14 + 6) * 2;
  const fit = (text) => Math.floor((room / (measure(text, 1) * CAPTION_WIDE)) * 2) / 2;
  if (fit(caption) >= 12.5) {
    const size = Math.min(13, fit(caption));
    return { lines: [caption], sizes: [size], size };
  }
  const i = caption.lastIndexOf("・");
  const split = i > 0 ? [caption.slice(0, i), caption.slice(i + 1)] : [caption];
  // 12pt で入らない行は、場所(「@」から)を次の行に送る(大会名と場所が長いとき。2026-12-21)
  const lines = split.flatMap((t) => {
    const at = t.lastIndexOf("@");
    return fit(t) < 12 && at > 0 ? [t.slice(0, at), t.slice(at)] : [t];
  });
  // どの行も 11pt 以上で入れば同じ大きさ。入らなければ、その行だけ小さくする
  const shared = Math.min(13, ...lines.map(fit));
  const sizes = shared >= 11 ? lines.map(() => shared) : lines.map((t) => Math.max(9, Math.min(13, fit(t))));
  return { lines, sizes, size: Math.max(...sizes) };
}

/** 上の1行(2行)の高さ */
function captionHeight(panel, width) {
  const { sizes } = captionLayout(panel.caption, width);
  return sizes.reduce((sum, n) => sum + Math.ceil(n * 1.2), 0);
}

/**
 * 領域の上の1行(期・体重の変化・大会)。左右の真ん中に置き、両側に薄い細線を引く(2026-12-21 ユーザー決定)。
 * 線の長さは文字の幅から決める(線が文字を押して切れないように)
 */
function renderCaptionRow(w, panel, width, c) {
  const { lines, sizes } = captionLayout(panel.caption, width);
  const row = w.addStack();
  row.layoutHorizontally();
  row.centerAlignContent();
  row.size = new Size(width, captionHeight(panel, width));
  const gap = 6;
  const textW = Math.min(width - 2 * (gap + 8), Math.ceil(Math.max(...lines.map((t, i) => measure(t, sizes[i]))) * CAPTION_WIDE));
  const lineW = Math.max(8, Math.floor((width - textW - gap * 2) / 2));
  const rule = () => {
    const l = row.addStack();
    l.size = new Size(lineW, 1);
    l.backgroundColor = Color.dynamic(new Color("#000000", 0.14), new Color("#ffffff", 0.2));
  };
  rule();
  row.addSpacer(gap);
  const block = row.addStack();
  block.layoutVertically();
  block.size = new Size(textW, 0);
  lines.forEach((text, i) => {
    const line = block.addStack();
    line.layoutHorizontally();
    line.size = new Size(textW, Math.ceil(sizes[i] * 1.2));
    line.centerAlignContent();
    line.addSpacer();
    addLabel(line, text, Font.semiboldSystemFont(sizes[i]), c.text);
    line.addSpacer();
  });
  row.addSpacer(gap);
  rule();
}

/**
 * 人の形の絵(2026-12-21 ユーザー依頼「アイコンをもう少しそれっぽく」)。灰色の人の形に、その部位だけ accent の色を塗る。
 * name は「body.<部位>」。背中は後ろから見た形(背中の広がりを V の字に塗り、背骨の線を残す)。
 * 形は 100 × 100 の枠の中の線(M: 始まり、L: 直線、Q: 曲線 [制御点, 終点])で書き、左半分を書いて左右に写す。
 * 曲線は細かい直線に分けて塗る。絵の中ではダーク・ライトで変わる色が使えないので、どちらの背景でも読める灰色
 */
const BODY_SHAPES = {
  // 肩から腰へ細くなる胴(左右で1つ)
  torso: [["M", 42, 19], ["Q", 31, 19, 25, 26], ["Q", 23, 31, 29, 37], ["Q", 33, 49, 37, 58], ["L", 63, 58], ["Q", 67, 49, 71, 37], ["Q", 77, 31, 75, 26], ["Q", 69, 19, 58, 19]],
  neck: [["M", 45, 13], ["L", 55, 13], ["L", 57, 22], ["L", 43, 22]],
  hips: [["M", 37, 56], ["L", 63, 56], ["Q", 64.5, 62, 64.5, 69], ["L", 35.5, 69], ["Q", 35.5, 62, 37, 56]],
  arm: [["M", 25, 27], ["Q", 31, 28, 31, 35], ["Q", 30, 42, 27, 46], ["Q", 26, 54, 25, 62], ["L", 19, 62], ["Q", 18, 54, 20, 46], ["Q", 18, 38, 21, 30]],
  leg: [["M", 35, 66], ["L", 49.5, 66], ["Q", 50, 76, 47, 84], ["Q", 47, 91, 46, 98], ["L", 39, 98], ["Q", 37, 91, 38, 84], ["Q", 33, 76, 35, 66]],
};
const BODY_PARTS = {
  chest: [[["M", 37, 25], ["L", 49.4, 25], ["L", 49.4, 37], ["Q", 42, 42, 35, 37], ["Q", 32, 30, 37, 25]]],
  back: [[["M", 29, 27], ["L", 49.4, 25], ["L", 49.4, 56], ["L", 46, 56], ["Q", 36, 44, 29, 27]]],
  shoulders: [[["M", 22, 28], ["Q", 23, 22, 30, 22], ["Q", 35, 24, 33, 30], ["Q", 29, 35, 22, 33], ["Q", 21, 30, 22, 28]]],
  // 腕は上腕だけ(二頭・三頭。2026-12-23 ユーザーの指摘「前腕まで色が入っている」)。前腕は forearm
  arms: [[["M", 25, 27], ["Q", 31, 28, 31, 35], ["Q", 30, 42, 27, 46], ["L", 20, 46], ["Q", 18, 38, 21, 30]]],
  forearm: [[["M", 27, 46], ["Q", 26, 54, 25, 62], ["L", 19, 62], ["Q", 18, 54, 20, 46]]],
  legs: [BODY_SHAPES.leg],
  abs: [41, 47, 53].map((y) => [["M", 43.5, y - 1], ["L", 49.2, y - 1], ["L", 49.2, y + 4], ["L", 43.5, y + 4]]),
};

/** 線の書き方を、塗る点の列にする(Q は 6 つの直線に分ける) */
function bodyPoints(spec, mirror) {
  const pts = [];
  const mx = (x) => (mirror ? 100 - x : x);
  for (const cmd of spec) {
    if (cmd[0] === "Q") {
      const [x0, y0] = pts[pts.length - 1];
      const [, cx, cy, x1, y1] = cmd;
      for (let i = 1; i <= 6; i++) {
        const t = i / 6;
        const a = (1 - t) * (1 - t);
        const b = 2 * (1 - t) * t;
        const c = t * t;
        pts.push([a * x0 + b * mx(cx) + c * mx(x1), a * y0 + b * cy + c * y1]);
      }
    } else pts.push([mx(cmd[1]), cmd[2]]);
  }
  return pts;
}

/**
 * 部位ごとに寄せて描く範囲(2026-12-21 ユーザー依頼「小さくて、ぱっと見分かりにくい。部位にややズーム。脚なら下半身」)。
 * [左, 上, 一辺](全身は 0〜100 の正方形)。肩と腕は両側が入るように、寄せ方を少し弱くする(片腕だけだと人の形に見えにくいため。Claude の判断)。
 * 肩は頭が見える範囲で、もう少し寄せる(2026-12-23 ユーザー依頼)
 */
const BODY_VIEWS = {
  chest: [24, 9, 52],
  back: [22, 14, 56],
  shoulders: [20, 1, 60],
  arms: [16, 8, 68],
  forearm: [16, 8, 68],
  legs: [24, 52, 52],
  abs: [26, 20, 48],
};

function bodyIcon(name, size, accent) {
  const key = String(name).replace(/^body\./, "");
  const part = BODY_PARTS[key];
  if (!part) return null;
  const S = Math.max(1, Math.round(size * 3));
  const [vx, vy, span] = BODY_VIEWS[key] || [0, 0, 100];
  const u = S / span;
  const X = (x) => (x - vx) * u;
  const Y = (y) => (y - vy) * u;
  const ctx = new DrawContext();
  ctx.size = new Size(S, S);
  ctx.opaque = false;
  ctx.respectScreenScale = false;
  const fill = (spec, both = true) => {
    for (const mirror of both ? [false, true] : [false]) {
      const points = bodyPoints(spec, mirror);
      const p = new Path();
      p.move(new Point(X(points[0][0]), Y(points[0][1])));
      for (const [x, y] of points.slice(1)) p.addLine(new Point(X(x), Y(y)));
      p.closeSubpath();
      ctx.addPath(p);
      ctx.fillPath();
    }
  };
  const grey = new Color("#8e8e93");
  ctx.setFillColor(grey);
  ctx.fillEllipse(new Rect(X(43), Y(2), 14 * u, 15 * u));
  fill(BODY_SHAPES.neck, false);
  fill(BODY_SHAPES.arm);
  fill(BODY_SHAPES.leg);
  fill(BODY_SHAPES.hips, false);
  fill(BODY_SHAPES.torso, false);
  ctx.setFillColor(new Color(accent || "#e8590c"));
  for (const spec of part) fill(spec);
  if (name === "body.back") {
    // 背骨の線(後ろから見た形だと分かるように)
    ctx.setFillColor(grey);
    ctx.fillRect(new Rect(X(49), Y(22), 2 * u, 36 * u));
  }
  return ctx.getImage();
}

/** 枠の絵: 「body.<部位>」なら人の形を描き、ほかは SF Symbols */
function gaugeIcon(gauge, size) {
  if (!gauge.icon) return null;
  if (String(gauge.icon).startsWith("body.")) return { image: bodyIcon(gauge.icon, size, gauge.accent), tint: false };
  const image = symbolImage(gauge.icon, size);
  return image ? { image, tint: true } : null;
}

/** 小さな枠の中身の高さ(文字の大きさ 1 倍のとき)。見出しと値・棒・一言・日数と目標の4段 */
const GRID_BASE_W = 73;
const GRID_BASE_H = 50;
/**
 * 大サイズに重ねたとき(wide)の枠(文字の大きさ 1 倍のとき。2026-12-21)。
 * 左に絵(上下の真ん中)、右に2段: 名前と「6 / 10–14」、「あと1日」と「3日前 / 4日毎」(wideLayout。棒は出さない)。
 * 横に広い枠を2列に並べる(2段目を1行に収めるため。4列の枠の幅では入らない)。
 * 残りの高さいっぱいには広げない(2026-12-20 ユーザー決定「各部位の縦幅をやや小さく」)。空いた分は枠の下に残る
 */
const GRID_WIDE_W = 150;
const GRID_WIDE_H = 34;
// (2026-12-20 ユーザー依頼「部位の名前をもっと大きく。そろそろ・あと1日は文字も強調」: 名前 13 → 15、塗った枠の一言は太く大きく)

/**
 * 小さな枠の列と段(2026-12-19)。段の数を変えて、文字の倍率(幅と高さの両方で収まる大きさ)がいちばん大きい形を選ぶ。
 * 同じなら段の多い方(枠が横に広くなる)。中サイズなら 4 → 2×2、6 → 3×2、8 → 4×2、10 → 5×2。
 * 大サイズに重ねたとき(wide)は、8 → 2×4、10 → 2×5、6 → 2×3(枠が低いので、1段の高さの下限も低い)
 */
function gaugeGridShape(n, width, height, gap, baseH = GRID_BASE_H, baseW = GRID_BASE_W, minRowH = 40) {
  let best = null;
  const maxRows = Math.max(1, Math.min(n, Math.floor((height + gap) / minRowH)));
  for (let rows = 1; rows <= maxRows; rows++) {
    const cols = Math.ceil(n / rows);
    if ((rows - 1) * cols >= n) continue;
    const cellW = Math.floor((width - gap * (cols - 1)) / cols);
    const cellH = Math.floor((height - gap * (rows - 1)) / rows);
    const fit = Math.min(cellW / baseW, cellH / baseH);
    if (!best || fit >= best.fit) best = { rows, cols, cellW, cellH, fit };
  }
  return { ...best, scale: Math.max(0.7, Math.min(1.5, best.fit)) };
}

/**
 * 部品で作る棒(2026-12-19。小さな枠用)。絵ではなく部品なので、ダーク・ライトで変わる色が使える。
 * 目標の位置は、すき間(切れ目)で示す。目標を超えた分も同じ色で、切れ目の先に続く。
 */
function addStackBar(stack, gauge, width, height, fg, track) {
  const bar = stack.addStack();
  bar.layoutHorizontally();
  bar.size = new Size(width, height);
  bar.cornerRadius = height / 2;
  const g = gaugeLayout(gauge.value, gauge.goal);
  const notch = 1.5;
  const segment = (w, color) => {
    if (w <= 0.5) return;
    const s = bar.addStack();
    s.size = new Size(w, height);
    s.backgroundColor = color;
  };
  if (!g) {
    segment(width, track);
    return bar;
  }
  const usable = width - notch;
  const goalX = usable * g.goalAt;
  // 値が 0 より大きければ、少なくとも丸1つ分は塗る
  const fillX = gauge.value > 0 ? Math.max(height, usable * g.fill) : 0;
  segment(Math.min(fillX, goalX), fg);
  segment(goalX - Math.min(fillX, goalX), track);
  bar.addSpacer(notch);
  segment(Math.max(0, fillX - goalX), fg);
  segment(usable - Math.max(fillX, goalX), track);
  return bar;
}

/**
 * 棒を4本以上並べる枠(中・大サイズ。2026-12-19。10本まで)。1つの枠は
 * 1段目に見出しと値、棒、2段目に一言(「あと2日」「そろそろ」)、3段目に note2(「2日前」)と目標(小さく)。
 * 押すと、その棒の画面を開く。
 * 色は少なく(2026-12-19 ユーザーの指摘「チグハグで色が多い」): 文字と棒は1色、accent は左の細い帯だけ、
 * fill は枠の塗り(solid: その色で塗り中は黒っぽい文字、soft: 薄く重ねて文字はふつう)。
 * 枠の内側の余白は、空きの部品で作る(枠の大きさ = 列の幅にそろえるため)。
 */
function renderGaugeGrid(w, panel, data, width, height, c, wide) {
  const gauges = (panel.gauges || []).slice(0, 10);
  const gap = 5;
  const shape = wide
    ? gaugeGridShape(gauges.length, width, Math.max(height, 60), gap, GRID_WIDE_H, GRID_WIDE_W, 22)
    : gaugeGridShape(gauges.length, width, Math.max(height, 60), gap);
  const { rows, cols, cellW } = shape;
  // 大サイズは大きくしすぎない(1.15 倍まで。枠の数が少ないときに名前だけ大きくならないように)
  const scale = wide ? Math.min(1.15, shape.scale) : shape.scale;
  const cellH = wide ? Math.min(shape.cellH, Math.round(GRID_WIDE_H * scale)) : shape.cellH;
  // 文字の大きさは 0.5pt 刻み
  const f = (n) => Math.round(n * scale * 2) / 2;
  const stripe = 3;
  const padX = scale < 0.9 ? 4 : 5;
  const innerW = cellW - stripe - padX * 2;
  const layout = wide ? wideLayout(gauges, innerW, f, scale, cellH) : null;
  const ink = new Color("#141a0a");
  const inkSub = new Color("#141a0a", 0.65);
  const inkTrack = new Color("#141a0a", 0.16);
  const track = Color.dynamic(new Color("#000000", 0.1), new Color("#ffffff", 0.16));
  for (let r = 0; r < rows; r++) {
    if (r > 0) w.addSpacer(gap);
    const row = w.addStack();
    row.layoutHorizontally();
    for (let i = 0; i < cols; i++) {
      if (i > 0) row.addSpacer(gap);
      const g = gauges[r * cols + i];
      const cell = row.addStack();
      cell.size = new Size(cellW, cellH);
      if (!g) continue;
      const solid = !!g.fill && g.fillTone !== "soft" && g.fillTone !== "faint";
      const text = solid ? ink : c.text;
      const sub = solid ? inkSub : c.sub;
      cell.layoutHorizontally();
      cell.cornerRadius = wide ? 9 : 10;
      cell.backgroundColor = !g.fill
        ? c.chip
        : solid
          ? new Color(g.fill)
          : g.fillTone === "faint"
            ? Color.dynamic(new Color(g.fill, 0.2), new Color(g.fill, 0.17))
            : Color.dynamic(new Color(g.fill, 0.45), new Color(g.fill, 0.3));
      if (g.path) cell.url = itemUrl(data, g.path);
      // 左の細い帯(同じ部位どうしで同じ色)
      const band = cell.addStack();
      band.size = new Size(stripe, cellH);
      if (g.accent) band.backgroundColor = new Color(g.accent);
      cell.addSpacer(padX);
      const ink3 = { text, sub, track: solid ? inkTrack : track };
      if (wide) {
        const body = cell.addStack();
        body.layoutHorizontally();
        body.centerAlignContent();
        body.size = new Size(innerW, cellH);
        renderWideCell(body, g, layout.cells[r * cols + i], layout, ink3);
      } else {
        const col = cell.addStack();
        col.layoutVertically();
        col.size = new Size(innerW, cellH);
        col.addSpacer();
        renderSmallCell(col, g, innerW, f, ink3);
        col.addSpacer();
      }
      cell.addSpacer(padX);
    }
  }
  // 描いた高さ(下の余白を決めるのに使う)
  return rows * cellH + gap * (rows - 1);
}

/** 中サイズの枠: 名前と値、棒、一言、日数と目標の4段 */
function renderSmallCell(col, g, innerW, f, ink) {
  const top = col.addStack();
  top.layoutHorizontally();
  top.bottomAlignContent();
  addLabel(top, g.label, Font.heavySystemFont(f(15)), ink.text);
  top.addSpacer(2);
  top.addSpacer();
  addLabel(top, g.valueText, Font.boldRoundedSystemFont(f(13.5)), ink.text);
  col.addSpacer(2);
  addStackBar(col, g, innerW, Math.max(3, f(4)), ink.text, ink.track);
  if (g.note) {
    col.addSpacer(2);
    // 塗った枠(そろそろ・あと1日)の一言は、太く大きく
    addLabel(col, g.note, g.fill && g.fillTone !== "faint" ? Font.heavySystemFont(f(13)) : Font.semiboldSystemFont(f(12)), ink.text);
  }
  if (g.note2 || g.goalText) {
    const bottom = col.addStack();
    bottom.layoutHorizontally();
    bottom.bottomAlignContent();
    if (g.note2) addLabel(bottom, g.note2, Font.mediumSystemFont(f(10)), ink.sub);
    bottom.addSpacer();
    if (g.goalText) addLabel(bottom, g.goalText, Font.mediumSystemFont(f(9.5)), ink.sub);
  }
}

/**
 * 大サイズの枠の文字の大きさと幅(2026-12-21 ユーザー依頼「あと何日と何日前の大きさがバラバラなので統一。ゲージはいらない。
 * 何日間隔が目安かも記載」)。棒は出さない。絵の右に2段で、どちらも左右に分ける:
 *   1段目: 名前 …… 「8 / 8–12」(セット数 / 目安)
 *   2段目: 「あと2日」 …… 「4日前 / 6日毎」(前にやった日 / 間隔の目安)
 * 2段目の文字(あと何日・何日前)は、全部の枠で同じ大きさ。いちばん長い枠が入る大きさにする(12pt まで、9.5pt より小さくはしない)。
 * 「/ 目安」は 1.5pt 小さく。1段目の数は2段目より 3pt 大きく、名前は残りの幅と高さに入る大きさ(全部の枠で同じ。14pt まで)
 */
function wideLayout(gauges, innerW, f, scale, cellH = GRID_WIDE_H) {
  const t = (n) => Math.round(n * Math.max(0.85, scale) * 2) / 2;
  const half = (n) => Math.floor(n * 2) / 2;
  const gap = 6;
  const icon = f(21);
  const iconGap = f(4);
  const parts = gauges.map((g) => ({
    name: g.label,
    count: g.valueText,
    goal: g.goalText ? ` / ${g.goalText}` : "",
    status: g.note || "",
    days: g.note2 || "",
    daysGoal: g.note2Goal ? ` / ${g.note2Goal}` : "",
    avail: innerW - (g.icon ? icon + iconGap : 0),
  }));
  const rowW = (p, x) => measure(p.status, x) + (p.status && (p.days || p.daysGoal) ? gap : 0) + measure(p.days, x) + measure(p.daysGoal, x - 1.5) + 2;
  let status = 9.5;
  for (let x = Math.min(12, t(12)); x >= 9.5; x -= 0.5) {
    if (parts.every((p) => rowW(p, x) <= p.avail)) {
      status = x;
      break;
    }
  }
  const goal = status - 1.5;
  const lineH = (n) => Math.ceil(n * 1.2);
  // 名前: 幅(数の分を引いた残り)と高さ(2段目と間の 2pt を引いた残り)の両方に入る大きさ
  const value0 = Math.min(t(15), status + 3);
  const countW = (p, v) => measure(p.count, v) + measure(p.goal, goal) + 2;
  const fitW = Math.min(...parts.map((p) => (p.avail - gap - countW(p, value0)) / Math.max(1, measure(p.name, 1))));
  const fitH = (cellH - 2 - lineH(status)) / 1.2;
  // 名前は 14pt まで(2026-12-21 ユーザー依頼「気持ち小さく、ほんとうに少しだけ」: 15 → 14)
  const name = Math.max(11, Math.min(t(14), half(fitW), half(fitH)));
  const value = Math.min(value0, name);
  return { sizes: { icon, iconGap, name, value, goal, status }, cells: parts };
}

/**
 * 大サイズに重ねたときの枠(2026-12-21): 左に絵(上下の真ん中)、右に2段(wideLayout)。
 * 2段目の「あと2日」は塗った枠(そろそろ・あと1日)で太く、「4日前」は薄い色、「/ 6日毎」はさらに小さく薄く
 */
function renderWideCell(body, g, cell, layout, ink) {
  const { sizes } = layout;
  const icon = gaugeIcon(g, sizes.icon);
  if (icon && icon.image) {
    const img = body.addImage(icon.image);
    img.imageSize = new Size(sizes.icon, sizes.icon);
    if (icon.tint) img.tintColor = ink.sub;
    body.addSpacer(sizes.iconGap);
  }
  const col = body.addStack();
  col.layoutVertically();
  col.size = new Size(cell.avail, 0);
  const top = col.addStack();
  top.layoutHorizontally();
  top.bottomAlignContent();
  addLabel(top, g.label, Font.heavySystemFont(sizes.name), ink.text);
  top.addSpacer();
  addLabel(top, g.valueText, Font.boldRoundedSystemFont(sizes.value), ink.text);
  if (cell.goal) addLabel(top, cell.goal, Font.mediumSystemFont(sizes.goal), ink.sub);
  col.addSpacer(2);
  const bottom = col.addStack();
  bottom.layoutHorizontally();
  bottom.bottomAlignContent();
  if (cell.status) addLabel(bottom, cell.status, g.fill && g.fillTone !== "faint" ? Font.heavySystemFont(sizes.status) : Font.semiboldSystemFont(sizes.status), ink.text);
  bottom.addSpacer();
  if (cell.days) addLabel(bottom, cell.days, Font.mediumSystemFont(sizes.status), ink.sub);
  if (cell.daysGoal) addLabel(bottom, cell.daysGoal, Font.mediumSystemFont(sizes.goal), ink.sub);
}

/** パネル(小): 合計と、棒を縦に並べる。押すとパネルの画面(小サイズは押し先が1つだけ) */
function renderPanelSmall(w, panel, data) {
  const c = palette(false);
  const inner = widgetSize("small") || { width: 130, height: 134 };
  w.url = itemUrl(data, panel.path);
  const total = panel.total;
  if (total) {
    const head = w.addStack();
    head.layoutHorizontally();
    head.bottomAlignContent();
    addLabel(head, total.valueText, Font.boldRoundedSystemFont(18), c.text);
    addLabel(head, ` ${total.label}`, Font.systemFont(10), c.sub);
    if (total.note) addLabel(w, total.note, Font.semiboldSystemFont(10), toneColor(total.tone, c));
    if (total.goal) {
      w.addSpacer(2);
      addGaugeImage(w, total, inner.width, 5, false);
    }
  }
  for (const g of (panel.gauges || []).slice(0, 3)) {
    w.addSpacer();
    const top = w.addStack();
    top.layoutHorizontally();
    top.bottomAlignContent();
    addLabel(top, g.label, Font.heavySystemFont(11), c.text);
    top.addSpacer(4);
    addGaugeValue(top, g, 11, c);
    top.addSpacer();
    if (g.note) addLabel(top, g.note.replace(/^あと/, "残"), Font.semiboldSystemFont(9), toneColor(g.tone, c));
    if (g.goal) {
      w.addSpacer(2);
      addGaugeImage(w, g, inner.width, 4, false);
    }
  }
  w.addSpacer();
}

/** パネル(ロック画面の長方形): 1行目に合計と一言、その下に棒を横に並べる(白だけで描く) */
function renderPanelRectangular(w, panel, data) {
  const c = palette(true);
  w.url = itemUrl(data, panel.path);
  const total = panel.total;
  if (total) {
    const head = w.addStack();
    head.layoutHorizontally();
    head.bottomAlignContent();
    addLabel(head, total.valueText, Font.boldRoundedSystemFont(15), c.text);
    addLabel(head, total.goalText ? `/${total.goalText}` : ` ${total.label}`, Font.systemFont(10), c.sub);
    head.addSpacer();
    if (total.note) addLabel(head, total.note.replace(/kcal/, ""), Font.semiboldSystemFont(10), c.text);
  }
  w.addSpacer(3);
  const gauges = (panel.gauges || []).slice(0, 3);
  const row = w.addStack();
  row.layoutHorizontally();
  const width = 150;
  const gap = 6;
  const colW = Math.floor((width - gap * (gauges.length - 1)) / Math.max(1, gauges.length));
  gauges.forEach((g, i) => {
    if (i > 0) row.addSpacer(gap);
    const col = row.addStack();
    col.layoutVertically();
    col.size = new Size(colW, 0);
    const top = col.addStack();
    top.layoutHorizontally();
    addLabel(top, g.label, Font.heavySystemFont(10), c.text);
    top.addSpacer(2);
    addLabel(top, g.valueText, Font.semiboldSystemFont(10), c.text);
    top.addSpacer();
    col.addSpacer(2);
    addGaugeImage(col, g, colW, 4, true);
    // あと何 g・超過何 g(2026-12-13 ユーザー要望。下の空きに入れる)
    if (g.shortNote) {
      col.addSpacer(2);
      addLabel(col, g.shortNote, Font.semiboldSystemFont(10), c.text);
    }
  });
}

/** パネル(ロック画面の円形): 合計の輪(目標に対する割合)と、真ん中に「あと〇」(超えたら「+〇」) */
function renderPanelCircular(w, panel, data) {
  w.addAccessoryWidgetBackground = true;
  w.url = itemUrl(data, panel.path);
  const total = panel.total || { label: panel.label, value: 0, goal: null, valueText: panel.label };
  const S = 180;
  const ctx = new DrawContext();
  ctx.size = new Size(S, S);
  ctx.opaque = false;
  ctx.respectScreenScale = false;
  const ring = (from, to, color, width) => {
    const p = new Path();
    const steps = Math.max(2, Math.ceil((to - from) * 120));
    const pts = [];
    for (let i = 0; i <= steps; i++) {
      const a = -Math.PI / 2 + 2 * Math.PI * (from + ((to - from) * i) / steps);
      pts.push(new Point(S / 2 + (S / 2 - width) * Math.cos(a), S / 2 + (S / 2 - width) * Math.sin(a)));
    }
    p.addLines(pts);
    ctx.addPath(p);
    ctx.setStrokeColor(color);
    ctx.setLineWidth(width);
    ctx.strokePath();
  };
  ring(0, 1, new Color("#ffffff", 0.25), 14);
  const ratio = total.goal ? Math.max(0, total.value / total.goal) : 0;
  if (ratio > 0) ring(0, Math.min(1, ratio), Color.white(), 14);
  const left = total.goal ? total.goal - total.value : null;
  const big = left === null ? total.valueText : Math.round(Math.abs(left)).toLocaleString("ja-JP");
  const small = left === null ? total.label : left >= 0 ? "あと" : "超過";
  ctx.setTextAlignedCenter();
  ctx.setTextColor(Color.white());
  ctx.setFont(Font.semiboldSystemFont(24));
  ctx.drawTextInRect(small, new Rect(0, 46, S, 30));
  ctx.setFont(Font.boldRoundedSystemFont(big.length > 4 ? 38 : 46));
  ctx.drawTextInRect(big, new Rect(0, 76, S, 56));
  const img = w.addImage(ctx.getImage());
  img.resizable = true;
  img.imageSize = new Size(68, 68);
}

/** パネルを大きさに合わせて描く */
function renderPanelFor(w, panel, data, family) {
  if (family === "accessoryRectangular") renderPanelRectangular(w, panel, data);
  else if (family === "accessoryCircular") renderPanelCircular(w, panel, data);
  else if (family === "accessoryInline") {
    w.url = itemUrl(data, panel.path);
    w.addText(panelInline(panel));
  } else if (family === "small") renderPanelSmall(w, panel, data);
  else renderPanel(w, panel, data, family || "medium");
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
    ["ホーム画面(中・さぶろーが出るとき)", "medium", "さぶろー"],
    ["ホーム画面(中)", "medium", ""],
    ["ホーム画面(大)", "large", ""],
    ...(typeof Device !== "undefined" && Device.isPad && Device.isPad() ? [["ホーム画面(特大・iPad)", "extraLarge", ""]] : []),
    ["気圧などのグラフ(中)", "medium", "グラフ"],
    ["グラフ(ロック画面)", "accessoryRectangular", "グラフ"],
    ["ボタン(中)", "medium", "ボタン"],
  ];
  const basePreviews = previews.slice();
  for (;;) {
    // 押したときの開き方は SABU6 の設定画面で変えるので、毎回読み直して今の設定を出す
    const result = await loadData(origin, readKey());
    const data = result.data || null;
    // 機能のパネル(例: 食事)は、SABU6 が返した名前ごとに、ホーム画面(中・小)とロック画面の3種類
    previews.splice(0, previews.length, ...basePreviews);
    const panelList = (data && data.panels) || [];
    if (panelList.length > 1) previews.push([`${panelList.map((p) => p.label).join("+")}(大)`, "large", panelList.map((p) => p.label).join("+")]);
    for (const p of panelList) {
      previews.push(
        [`${p.label}(中)`, "medium", p.label],
        [`${p.label}(小)`, "small", p.label],
        [`${p.label}(ロック画面・長方形)`, "accessoryRectangular", p.label],
        [`${p.label}(ロック画面・円形)`, "accessoryCircular", p.label],
        [`${p.label}(ロック画面・1行)`, "accessoryInline", p.label],
      );
    }
    const a = new Alert();
    a.title = "SABU6 のウィジェット";
    a.message = [
      "合言葉は保存済みです。",
      data ? `押したときの開き方: ${openLabel(data.open)}` : "SABU6 に接続できませんでした(押したときの開き方を読めません)。",
      "見たい大きさを選ぶか、押したときの動きを試してください。",
    ].join("\n");
    for (const [label] of previews) a.addAction(label);
    a.addAction("押したときの動きを試す(機能の中の画面を開く)");
    const firstLink = data && data.links && data.links[0];
    if (firstLink) a.addAction(`上の段のアイコンを押したときの動きを試す(${firstLink.label}を開く)`);
    a.addDestructiveAction("合言葉を入れ直す");
    a.addCancelAction("閉じる");
    const choice = await a.present();
    if (choice === -1) return;
    if (choice === previews.length) {
      // ウィジェットを押したときと同じ流れで開く(ウィジェットの更新を待たずに試せる)。
      // 画面が移ることを確かめられるよう、機能の中の画面(予報の段やグラフの画面)を開く
      const path = (data && ((data.forecasts && data.forecasts[0] && data.forecasts[0].path) || (data.charts[0] && data.charts[0].path))) || "/";
      await openFromWidget(origin, path);
      return;
    }
    if (firstLink && choice === previews.length + 1) {
      await openLinkFromWidget(origin, firstLink.id);
      return;
    }
    if (choice === previews.length + (firstLink ? 2 : 1)) {
      await askKey(origin);
      continue;
    }
    const [, family, parameter] = previews[choice];
    const w = await buildWidget(origin, family, parameter);
    if (family === "accessoryRectangular") await w.presentAccessoryRectangular();
    else if (family === "accessoryCircular") await w.presentAccessoryCircular();
    else if (family === "accessoryInline") await w.presentAccessoryInline();
    else if (family === "small") await w.presentSmall();
    else if (family === "large") await w.presentLarge();
    else if (family === "extraLarge") await w.presentExtraLarge();
    else await w.presentMedium();
  }
}

/**
 * ウィジェットを押して、このスクリプトが開かれたとき: SABU6 に「次に開く画面」を伝えてから、設定の開き方で SABU6 を開く。
 * 伝えられなくても(通信できないなど)、SABU6 は開く(ホームが開くだけ)。
 */
async function openFromWidget(origin, path) {
  const key = readKey();
  if (key) {
    try {
      const r = new Request(`${origin}/api/widget/navigate`);
      r.method = "POST";
      r.headers = { Authorization: `Bearer ${key}`, "User-Agent": "SABU6-Widget", "Content-Type": "application/json" };
      r.body = JSON.stringify({ path });
      r.timeoutInterval = 8;
      await r.loadJSON();
    } catch (e) {
      // 伝えられなくても開く
    }
  }
  const { fm, dir } = files();
  const cache = fm.joinPath(dir, DATA_FILE);
  let open = null;
  if (fm.fileExists(cache)) open = JSON.parse(fm.readString(cache)).data.open;
  if (!open && key) {
    const result = await loadData(origin, key);
    if (result.data) open = result.data.open;
  }
  const host = origin.replace(/^https?:\/\//, "");
  const template = open ? open.template : "https://{host}{path}";
  Safari.open(buildOpenUrl(template, open ? open.host : host, path, open ? open.shortcutName : ""));
}

/**
 * ボタンのウィジェット(Parameter「ボタン」。2026-12-04 ユーザー要望)。
 * 押すと、そのボタンのショートカットを動かす(shortcuts://run-shortcut)。iPhone はまず Scriptable を開き、
 * Scriptable がショートカットのアプリを開いて動かす(Scriptable のウィジェットには、その場で動くボタンを置けない)。
 * 並び: 中・大は 4 列、特大は 6 列。行の数は、ボタンの数で決める(中は 4×3 の 12 個まで)。
 * 小サイズは押し先を1つしか持てない(Scriptable の説明)ので、ボタンは置かない。
 */
function renderButtons(w, data, family) {
  const c = palette(false);
  const buttons = data.buttons || [];
  if (buttons.length === 0) {
    addLabel(w, "ボタン", Font.boldSystemFont(14), c.text);
    w.addSpacer(4);
    addLabel(w, "SABU6 の 設定 → ウィジェット → 6. ボタン で、ボタンを登録してね", Font.systemFont(12), c.sub, 4);
    return;
  }
  const cols = family === "extraLarge" ? 6 : 4;
  const maxRows = family === "large" || family === "extraLarge" ? 4 : 3;
  const shown = buttons.slice(0, cols * maxRows);
  const rows = Math.ceil(shown.length / cols);
  const fallback = { medium: { width: 310, height: 134 }, large: { width: 310, height: 330 }, extraLarge: { width: 687, height: 318 } };
  const inner = widgetSize(family) || fallback[family] || fallback.medium;
  const gap = 6;
  const cellW = Math.floor((inner.width - gap * (cols - 1)) / cols);
  // 大・特大で行が少ないときは、正方形より縦長にしない
  const cellH = Math.min(Math.floor((inner.height - gap * (rows - 1)) / rows), Math.round(cellW * 1.1));
  const iconSize = Math.max(14, Math.min(34, Math.round(cellH * 0.38)));
  const labelSize = Math.max(9, Math.min(14, Math.round(cellH * 0.17)));
  w.addSpacer();
  for (let r = 0; r < rows; r++) {
    if (r > 0) w.addSpacer(gap);
    const line = w.addStack();
    line.layoutHorizontally();
    for (let i = 0; i < cols; i++) {
      if (i > 0) line.addSpacer(gap);
      const b = shown[r * cols + i];
      const cell = line.addStack();
      cell.size = new Size(cellW, cellH);
      if (!b) continue;
      cell.layoutVertically();
      cell.centerAlignContent();
      cell.cornerRadius = 14;
      cell.backgroundColor = c.chip;
      cell.url = shortcutRunUrl(b.shortcut);
      cell.addSpacer();
      if (b.icon) addCentered(cell, b.icon, Font.systemFont(iconSize), c.text);
      addCentered(cell, b.label, Font.semiboldSystemFont(labelSize), c.text);
      cell.addSpacer();
    }
  }
  w.addSpacer();
}

/** ショートカットを動かす URL(サーバーの shortcutRunUrl と同じ) */
function shortcutRunUrl(name) {
  return `shortcuts://run-shortcut?name=${encodeURIComponent(name)}`;
}

/** Parameter がボタンのウィジェットか */
function isButtonsParameter(parameter) {
  return (parameter || "").trim() === "ボタン";
}

/** 前回保存した値(無ければ取り直す)。押したときの処理で使う */
async function savedData(origin) {
  const { fm, dir } = files();
  const cache = fm.joinPath(dir, DATA_FILE);
  if (fm.fileExists(cache)) return JSON.parse(fm.readString(cache)).data;
  const key = readKey();
  if (!key) return null;
  const result = await loadData(origin, key);
  return result.data || null;
}

/**
 * 外部のアプリのアイコンを押して、このスクリプトが開かれたとき: そのアプリのリンクを開く。
 * 開くのは、SABU6 が返した一覧(links)にある URL だけ(押し先の URL に書かれた URL は開かない)。
 */
async function openLinkFromWidget(origin, id) {
  let data = await savedData(origin);
  let link = data && (data.links || []).find((l) => l.id === id);
  if (!link && readKey()) {
    // 保存した値が古く、一覧に無いときは取り直す
    const result = await loadData(origin, readKey());
    data = result.data || null;
    link = data && (data.links || []).find((l) => l.id === id);
  }
  if (link) Safari.open(link.url);
}

async function main(options) {
  const origin = String(options.origin).replace(/\/+$/, "");
  const target = args.queryParameters && args.queryParameters.sabu6open;
  const linkId = args.queryParameters && args.queryParameters.sabu6link;
  if (config.runsInApp && linkId) {
    await openLinkFromWidget(origin, String(linkId));
  } else if (config.runsInApp && target) {
    await openFromWidget(origin, String(target));
  } else if (config.runsInWidget || config.runsInAccessoryWidget) {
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
  _test: { pickPanel, pickPanels, gaugeGridShape, bodyIcon, wideLayout, measure, captionLayout, gaugeLayout, panelInline, isButtonsParameter, shortcutRunUrl, runUrl, linkRunUrl, hashText, forecastLayout, alignedRange, alignedLayout, sinceLine, openLabel, showsCharacter, chooseIdleImage, pickImage, valueAt, effectiveLevel, pickFocus, formatSpan, staticMain, buildOpenUrl, nextRefresh, pickChart, chartWindow, valueRange, jstHour, jstDay, jstClock },
};
