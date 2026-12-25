/**
 * iPhone のウィジェット(Scriptable で描く。引き継ぎメモ 12 節)の、共通の形。サーバーと画面の両方で使う。
 *
 * - 各機能が feature.ts の widget で「載せる項目とグラフ」を宣言し、server.ts の widget(ctx) で値を返す。
 *   共通部分はそれを集めて、ウィジェット専用の読み取り口(/api/widget/data)で返すだけで、中身は知らない。
 * - 経過時間は、前回の時刻(since)だけを返し、iPhone 側で数える(更新が遅れても表示は正しく進む)。
 * - 目立たせ方が時間で変わるもの(授乳の目安が近い、など)は、その時刻(warnFrom、focusFrom)を返し、iPhone 側で判定する。
 */

/** 項目の目立たせ方。warn: 注意(色と「!」)、notice: 少し目立たせる、normal: ふつう */
export type WidgetLevel = "normal" | "notice" | "warn";

/** 機能が宣言する、ウィジェットに載せる項目(順番は order の小さい順。ロック画面は上から3つ、中サイズは4つ) */
export interface WidgetItemDef {
  /** 機能の中で一意な名前(英小文字・数字) */
  key: string;
  /** 設定画面に出す名前 */
  label: string;
  /** 全機能を通した並び順(小さいほど上・左) */
  order: number;
  /** ロック画面の長方形に出すか(既定は出す。ロック画面は上から3つ) */
  lockScreen?: boolean;
}

/** 機能が宣言する、ウィジェットに出せるグラフ */
export interface WidgetChartDef {
  key: string;
  /** Scriptable のウィジェットの「Parameter」に書く名前(全機能で一意) */
  label: string;
}

/**
 * 機能が宣言する、ウィジェットのパネル(2026-12-13 ユーザー要望。例: 食事記録の「食事」)。
 * Scriptable のウィジェットの Parameter に label を書くと、そのパネルだけを、決まった形(合計・棒・ボタン)で出す。
 * 中身(何の棒か、どのボタンか)は機能が決め、共通部分は並べ方だけを持つ。
 */
export interface WidgetPanelDef {
  key: string;
  /** Scriptable のウィジェットの「Parameter」に書く名前(グラフの名前も含めて全機能で一意) */
  label: string;
}

export interface FeatureWidgetDef {
  items?: WidgetItemDef[];
  charts?: WidgetChartDef[];
  panels?: WidgetPanelDef[];
}

/**
 * パネルの棒(1本)。value / goal と棒、その下の一言を出す。棒は目標の 125% までを描き、目標の位置に区切りを入れる。
 * 文字は機能が作る(単位や小数の桁、「あと〇g」の言い方は機能ごとに違うため)。
 */
export interface WidgetGauge {
  /** 見出し(例: 「P」「kcal」) */
  label: string;
  value: number;
  /** 目標。無ければ棒を出さない */
  goal: number | null;
  /** 値の文字(例: 「93.7」) */
  valueText: string;
  /** 目標の文字(例: 「182.0g」)。無ければ出さない */
  goalText?: string | null;
  /** 棒の下の一言(例: 「あと88.3g」「12g 多い」) */
  note?: string | null;
  /**
   * 小さな枠の名前の前の絵(2026-12-20)。大サイズにパネルを重ねたときだけ出す(中サイズは場所が無い)。
   * SF Symbols の名前か、「body.<部位>」(人の形に、その部位を accent の色で塗った絵。iPhone 側で描く。2026-12-21)。
   * 部位は chest(胸)・back(背中)・shoulders(肩)・arms(上腕)・forearm(前腕)・legs(脚)・abs(腹)
   */
  icon?: string | null;
  /**
   * 小さな枠(棒が4本以上)の3段目の、小さな一言(例: 「2日前」。2026-12-19)。無ければ出さない。
   * 大サイズにパネルを重ねたときは、note(左)と同じ段の右に、同じ大きさの薄い字で出す(例: 「あと1日 …… 3日前 / 4日毎」。2026-12-21)
   */
  note2?: string | null;
  /**
   * note2 の目安(例: 「6日毎」。2026-12-21)。大サイズにパネルを重ねたときだけ、note2 の右に「/ 6日毎」と小さく出す。
   * 無ければ出さない
   */
  note2Goal?: string | null;
  /** 狭いところ(ロック画面の長方形)の一言(例: 「あと88g」「超過12g」)。無ければ出さない */
  shortNote?: string | null;
  /** 一言の色。ok: 達成(緑)、warn: 注意(赤)、normal: ふつう */
  tone: "normal" | "ok" | "warn";
  /** 棒の色(#rrggbb。明るい背景でも暗い背景でも読める色) */
  color: string;
  /**
   * 押したときに開く画面(機能の中のパス。2026-12-19)。棒を4本以上並べる小さな枠(中・大サイズ)のときだけ使う。
   * 無ければパネルの画面
   */
  subPath?: string | null;
  /**
   * 小さな枠の左の細い帯の色(#rrggbb。2026-12-19。筋トレでは上の部位ごとにそろえる)。小さな枠のときだけ使う。
   * (枠線は色が多くてごちゃごちゃしたので、細い帯に変えた。ユーザーの指摘)
   */
  accent?: string | null;
  /** 小さな枠を塗る色(#rrggbb。2026-12-19。目立たせたい枠。筋トレの「そろそろ」「あと1日」)。小さな枠のときだけ使う */
  fill?: string | null;
  /**
   * 塗り方。solid: その色で塗り、中の文字と棒はライト・ダークどちらでも黒っぽい色(明るい色で塗る前提)。
   * soft: 薄く重ね、文字はふつうの色。faint: soft よりさらに薄く(2026-12-21。あと2日 → あと1日 → そろそろの濃さの段)。無ければ solid
   */
  fillTone?: "solid" | "soft" | "faint" | null;
}

/** パネルのボタン(押すと、機能の中の画面を開く) */
export interface WidgetPanelButton {
  /** SF Symbols の名前(例: 「sunrise.fill」) */
  icon: string;
  label: string;
  /** 絵の下に添える短い名前(例: 「朝」)。無ければ出さない */
  caption?: string | null;
  /** 開く画面(機能の中のパス。例: 「add/?slot=breakfast」→ /<機能ID>/add/?slot=breakfast) */
  subPath: string;
  /** 済んだもの(色を付けて目立たせる。例: 記録のある食事区分) */
  done?: boolean;
}

/** パネルの今の値(機能の server.ts の widget が返す) */
export interface WidgetPanelValue {
  key: string;
  /** 上の段の見出し(例: 「今日」) */
  title?: string | null;
  /** 大きく出す合計(例: カロリー)。中サイズでは上の段、ロック画面では1行目 */
  total?: WidgetGauge | null;
  /**
   * 横に並べる棒(例: P・F・C)。3本までは大きな枠に横一列。
   * 4本以上(10本まで)は、中・大サイズで小さな枠を並べる(2026-12-19。筋トレの部位)。列と段は、文字がいちばん大きくなる形を選ぶ
   * (中サイズなら 4本 → 2×2、6本 → 3×2、8本 → 4×2、10本 → 5×2)。小サイズとロック画面は上の3本だけ
   */
  gauges: WidgetGauge[];
  /** ボタン(6つまで。中・大サイズだけ) */
  buttons?: WidgetPanelButton[];
  /**
   * ボタンの出し方(2026-12-19)。row: 下の段に大きく(初めの形)、header: 上の段に(title が無ければ横いっぱい)。無ければ row。
   * header のボタンは、大サイズにパネルを重ねたとき(Parameter「筋トレ+食事」など)は出さない(2026-12-20。枠を押せば同じ所へ行けるため)
   */
  buttonStyle?: "row" | "header" | null;
  /** ロック画面の時計の上の1行(無ければ合計から作る) */
  inline?: string | null;
  /** 押したときに開く画面(機能の中のパス)。無ければ機能のホーム */
  subPath?: string | null;
  /** 目標が無いときなどの一言(棒の代わりに出す) */
  message?: string | null;
  /**
   * 大サイズにパネルを重ねたときに、領域の端に出す1行(2026-12-21。例: 「増量期 134日目(70.0kg→60.2kg→66.8kg)・大会まで140日(2027年5月10日)」)。
   * ほかの領域の側に置く(いちばん上の領域なら下端、ほかは上端。どちらの順に重ねても2つの領域の間に来る)。
   * 左右の真ん中に置き、両側に薄い細線を引く。中サイズには出さない(場所が無い)
   */
  caption?: string | null;
}

/** 項目の今の値(機能の server.ts の widget が返す) */
export interface WidgetItemValue {
  key: string;
  /** 行の見出し(例: 「授乳」)。状態で変わるときは、ここで変える(例: 「睡眠」) */
  label: string;
  /** 経過を数える基準の時刻(ISO)。iPhone 側で「2h 15m前」と、その時刻(hh:mm)を出す */
  since?: string | null;
  /** 中・大サイズで since の時刻に付ける言葉(既定は「前回」。例: 「起きた」「寝た」) */
  sinceLabel?: string | null;
  /** 残りを数える目標の時刻(ISO)。過ぎたら「過ぎて〇分」と数える */
  until?: string | null;
  /** 値の文字(経過時間が無いときの本文、または経過時間の後ろ) */
  text?: string | null;
  /** 補足(例: 「次 11:40」) */
  sub?: string | null;
  /** 今の目立たせ方 */
  level: WidgetLevel;
  /** この時刻を過ぎたら warn にする(iPhone 側で判定) */
  warnFrom?: string | null;
  /** 小サイズで大きく出し始める時刻(これが無い項目は、小サイズに出さない) */
  focusFrom?: string | null;
  /** 見出しの前に付ける絵文字(中サイズの横並び・小サイズ。ロック画面には出さない) */
  icon?: string | null;
  /** 中・大サイズの横並びで、補足の下に出す集計(絵文字つき。例: { icon: "🥛", text: "720ml" }) */
  stats?: { icon: string; text: string }[] | null;
  /** 小サイズで大きく出すときの見出しと補足。big が無ければ、経過時間(または残り)を大きく出す */
  focus?: { title: string; big?: string | null; sub?: string | null } | null;
}

/** グラフの帯(注意の時間帯など) */
export interface WidgetBand {
  /** UTC ミリ秒 */
  from: number;
  to: number;
  /** 帯の名前(例: 「注意」) */
  label: string;
  /** 1: 弱 2: 中 3: 強 */
  strength: 1 | 2 | 3;
  /** 上向きの変化の帯なら true(色を変える) */
  up?: boolean;
}

/** グラフの今の値(機能の server.ts の widget が返す) */
export interface WidgetChartValue {
  key: string;
  /** グラフの上の1行(例: 「気圧 1012hPa・次の注意 明日3時〜」) */
  title: string;
  unit: string;
  /** [UTC ミリ秒, 値] の組(時刻の順) */
  points: [number, number][];
  bands: WidgetBand[];
  /**
   * 日ごとのまとめ(大サイズで、グラフの右の、予報の段の日の欄の真上に出す。例: 明日・明後日)。
   * from・to はその日の範囲(UTC ミリ秒)。iPhone 側は、その日の値を欄の幅に縮めた小さなグラフを描き、lines を上に重ねる
   */
  days?: { label: string; from?: number; to?: number; lines: WidgetForecastLine[] }[];
}

/** 予報の欄の値の1行。tone で色を変える(main: ふつう、rain: 降水の青、sub: 薄い) */
export interface WidgetForecastLine {
  text: string;
  tone?: "main" | "rain" | "sub" | "warn";
}

/**
 * 予報の段(大サイズの気圧のグラフの下。2026-12-03 ユーザー決定)。iPhone 側は1枚の絵として描く(文字の大きさをそろえるため)。
 * slots は時間ごとの欄(例: 今日の3時間ごと)、days は右に並べる日ごとの欄(例: 明日・明後日)。past は過ぎた欄(薄く出す)。
 * 欄の lines は、どの欄も同じ行数にそろえる(値の無い行は空の文字)。
 */
export interface WidgetForecast {
  key: string;
  /** 段の見出し(例: 「📍自宅」。どこの予報かを出す) */
  title?: string | null;
  /** 押したときに開く、機能の中の画面(例: "forecast/" → /<機能ID>/forecast/)。無ければ機能のホーム */
  subPath?: string | null;
  /** current は今の時刻を含む欄(目立たせる) */
  /** at は欄の始まりの時刻(UTC ミリ秒。大サイズで気圧のグラフの時刻を欄にそろえるため) */
  slots: { at: number; label: string; icon: string; lines: WidgetForecastLine[]; past?: boolean; current?: boolean }[];
  days: { label: string; icon: string; lines: WidgetForecastLine[] }[];
}

/** 一言の候補。共通部分は priority がいちばん大きいものを選ぶ */
export interface WidgetLine {
  text: string;
  priority: number;
}

/** 機能の server.ts の widget が返すもの */
export interface FeatureWidgetData {
  /** ウィジェットの上の段に出す短い文(例: 「生後45日」) */
  headline?: string[];
  items?: WidgetItemValue[];
  charts?: WidgetChartValue[];
  /** 予報の段(大サイズ) */
  forecasts?: WidgetForecast[];
  /** パネル(Parameter に名前を書いたときだけ出す) */
  panels?: WidgetPanelValue[];
  /** 基準の外など、ふだんは出さず、そのときだけ目立たせる短い文(例: 「室温 19.2℃(下限 20℃)」) */
  alerts?: string[];
  /** さぶろーの一言の候補 */
  lines?: WidgetLine[];
}

/** 押したときの開き方(人ごとの設定) */
export type WidgetOpenMode = "webapp" | "shortcut" | "safari" | "custom";

export interface WidgetOptions {
  open: WidgetOpenMode;
  /** ショートカット経由のときの、ショートカットの名前 */
  shortcutName: string;
  /** 自分で決めた形({host} と {path} を入れる) */
  customTemplate: string;
  /** 注意になっている項目が無いとき、ホーム画面のウィジェットをさぶろーの画像にする(2026-12-02 ユーザー決定。初期値はオン。条件は 2026-12-03 に変更) */
  idleCharacter: boolean;
}

export const DEFAULT_WIDGET_OPTIONS: WidgetOptions = {
  open: "webapp",
  shortcutName: "SABU6を開く",
  customTemplate: "webapp://{host}{path}",
  idleCharacter: true,
};

/** 押したときの URL の形。{host} はホスト名、{path} は開く画面のパス(/ で始まる) */
export const OPEN_TEMPLATES: Record<Exclude<WidgetOpenMode, "custom">, string> = {
  webapp: "webapp://{host}{path}",
  shortcut: "shortcuts://run-shortcut?name={name}&input=text&text={path}",
  safari: "https://{host}{path}",
};

export const OPEN_MODE_LABEL: Record<WidgetOpenMode, string> = {
  webapp: "ホーム画面の SABU6(webapp://、非公式)",
  shortcut: "ショートカット経由",
  safari: "Safari",
  custom: "自分で決めた形",
};

/** 押したときの URL の形(人ごとの設定から) */
export function openTemplate(options: WidgetOptions): string {
  return options.open === "custom" ? options.customTemplate : OPEN_TEMPLATES[options.open];
}

/** 押したときの URL を組み立てる(Scriptable の本体も同じ計算をする。テストで両方を確かめる) */
export function buildOpenUrl(template: string, host: string, path: string, shortcutName: string): string {
  return template
    .replace(/\{host\}/g, host)
    .replace(/\{name\}/g, encodeURIComponent(shortcutName))
    .replace(/\{path\}/g, template.startsWith("shortcuts:") ? encodeURIComponent(path) : path);
}

const OPEN_MODES: readonly WidgetOpenMode[] = ["webapp", "shortcut", "safari", "custom"];

/** 保存されていた値を、足りない分を既定で補って読む */
export function normalizeWidgetOptions(value: unknown): WidgetOptions {
  const v = (value && typeof value === "object" ? value : {}) as Partial<Record<keyof WidgetOptions, unknown>>;
  return {
    open: OPEN_MODES.includes(v.open as WidgetOpenMode) ? (v.open as WidgetOpenMode) : DEFAULT_WIDGET_OPTIONS.open,
    shortcutName: typeof v.shortcutName === "string" && v.shortcutName.trim() ? v.shortcutName.trim() : DEFAULT_WIDGET_OPTIONS.shortcutName,
    customTemplate:
      typeof v.customTemplate === "string" && v.customTemplate.trim() ? v.customTemplate.trim() : DEFAULT_WIDGET_OPTIONS.customTemplate,
    idleCharacter: typeof v.idleCharacter === "boolean" ? v.idleCharacter : DEFAULT_WIDGET_OPTIONS.idleCharacter,
  };
}

/** 画面から送られた設定の検査(誤りがあればメッセージ) */
export function validateWidgetOptions(value: unknown): { ok: true; value: WidgetOptions } | { ok: false; error: string } {
  if (!value || typeof value !== "object") return { ok: false, error: "設定の形式が正しくありません" };
  const v = value as Record<string, unknown>;
  if (!OPEN_MODES.includes(v.open as WidgetOpenMode)) return { ok: false, error: "開き方が正しくありません" };
  if (typeof v.idleCharacter !== "boolean") return { ok: false, error: "さぶろーを出すかの値が正しくありません" };
  if (typeof v.shortcutName !== "string" || !v.shortcutName.trim() || v.shortcutName.length > 60) {
    return { ok: false, error: "ショートカットの名前は1〜60文字にしてください" };
  }
  if (typeof v.customTemplate !== "string" || !/^[a-z][a-z0-9+.-]*:/i.test(v.customTemplate.trim()) || v.customTemplate.length > 300) {
    return { ok: false, error: "自分で決めた形は「webapp://{host}{path}」のように、URL の形で書いてください" };
  }
  if (!v.customTemplate.includes("{path}")) return { ok: false, error: "自分で決めた形には {path} を入れてください" };
  return { ok: true, value: normalizeWidgetOptions(v) };
}

/**
 * ボタンのウィジェット(2026-12-04 ユーザー要望): 押すと iPhone のショートカットを動かすボタンを並べる。
 * 例: 育児の記録のアプリが用意した Siri ショートカット(押した時刻で記録する)を、ボタン1つで呼ぶ。人ごとの設定。
 * Scriptable のウィジェットの Parameter に WIDGET_BUTTONS_PARAMETER を書くと、この表示になる。
 */
export interface WidgetButton {
  /** ボタンに大きく出す絵文字(空でもよい) */
  icon: string;
  /** ボタンの名前(短く) */
  label: string;
  /** 動かすショートカットの名前(ショートカットのアプリでの名前と同じ) */
  shortcut: string;
}

/** ボタンの数の上限(中サイズで 4×3 まで並ぶ) */
export const WIDGET_BUTTON_MAX = 12;
export const WIDGET_BUTTONS_PARAMETER = "ボタン";
const BUTTON_ICON_MAX = 16;
const BUTTON_LABEL_MAX = 12;
const BUTTON_SHORTCUT_MAX = 60;

/** ショートカットを動かす URL(Apple の公式の URL スキーム) */
export function shortcutRunUrl(name: string): string {
  return `shortcuts://run-shortcut?name=${encodeURIComponent(name)}`;
}

/** 保存した値を、決まった形にそろえる(壊れた値は捨てる) */
export function normalizeWidgetButtons(value: unknown): WidgetButton[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((b): b is Record<string, unknown> => !!b && typeof b === "object")
    .map((b) => ({
      icon: typeof b.icon === "string" ? b.icon.trim() : "",
      label: typeof b.label === "string" ? b.label.trim() : "",
      shortcut: typeof b.shortcut === "string" ? b.shortcut.trim() : "",
    }))
    .filter((b) => b.label && b.shortcut)
    .slice(0, WIDGET_BUTTON_MAX);
}

/** 画面から送られたボタンの検査(誤りがあればメッセージ) */
export function validateWidgetButtons(value: unknown): { ok: true; value: WidgetButton[] } | { ok: false; error: string } {
  if (!Array.isArray(value)) return { ok: false, error: "ボタンの形式が正しくありません" };
  if (value.length > WIDGET_BUTTON_MAX) return { ok: false, error: `ボタンは${WIDGET_BUTTON_MAX}個までです` };
  for (const [i, raw] of value.entries()) {
    const b = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const n = i + 1;
    if (typeof b.icon !== "string" || b.icon.trim().length > BUTTON_ICON_MAX) return { ok: false, error: `${n}つ目の絵文字は${BUTTON_ICON_MAX}文字までにしてください` };
    if (typeof b.label !== "string" || !b.label.trim() || b.label.trim().length > BUTTON_LABEL_MAX) {
      return { ok: false, error: `${n}つ目の名前は1〜${BUTTON_LABEL_MAX}文字にしてください` };
    }
    if (typeof b.shortcut !== "string" || !b.shortcut.trim() || b.shortcut.trim().length > BUTTON_SHORTCUT_MAX) {
      return { ok: false, error: `${n}つ目のショートカットの名前は1〜${BUTTON_SHORTCUT_MAX}文字にしてください` };
    }
  }
  return { ok: true, value: normalizeWidgetButtons(value) };
}

/** ウィジェット専用の読み取り口が返すもの(/api/widget/data) */
export interface WidgetResponse {
  /** 形の版(Scriptable の本体が、知らない版なら更新を促す) */
  v: 1;
  /** サーバーの時刻(ISO) */
  now: string;
  /** 上の段に出す短い文 */
  headline: string[];
  /** 並び順に並べた項目。path は押したときに開く画面、lock はロック画面に出すか */
  items: (WidgetItemValue & { id: string; path: string; lock: boolean })[];
  charts: (WidgetChartValue & { id: string; label: string; path: string })[];
  forecasts: (WidgetForecast & { id: string; path: string })[];
  /** パネル。path は押したときに開く画面、ボタンの path も同じ形(古い Scriptable の本体は読まないので、版は上げない) */
  panels?: (Omit<WidgetPanelValue, "buttons" | "gauges"> & {
    id: string;
    label: string;
    path: string;
    gauges: (WidgetGauge & { path: string })[];
    buttons: (WidgetPanelButton & { path: string })[];
  })[];
  alerts: { text: string; path: string }[];
  line: string | null;
  /** キャラクターの画像(登録が無ければ null)。version が変わったときだけ取り直す */
  character: { version: number } | null;
  unread: number;
  open: { template: string; host: string; shortcutName: string };
  /** ウィジェット用のさぶろーの画像(最大10枚。iPhone 側でランダムに1枚選び、一度取った画像は保存して使い回す) */
  images: { id: number }[];
  /** 注意になっている項目が無いとき、ホーム画面のウィジェットをさぶろーの画像にするか(人ごとの設定) */
  idleCharacter: boolean;
  /** さぶろーの画像の上に重ねて出すもの(開発者向け設定。見た目を試すため) */
  overlay: WidgetOverlay;
  /**
   * 外部のアプリを開くボタン(機能の headerLink。中・大・特大の上の段の右に、アイコンで出す。2026-12-03 ユーザー要望)。
   * icon: 設定の「アイコン」で登録した画像があれば { version }(/api/widget/link-icon/<id> から取る)、
   * 無ければ機能が宣言した https の画像 { url }、どちらも無ければ null(名前の文字を出す)。
   */
  links: WidgetLink[];
  /** ボタンのウィジェットのボタン(人ごとの設定。Parameter「ボタン」のときに並べる) */
  buttons: WidgetButton[];
}

export interface WidgetLink {
  /** 機能の ID */
  id: string;
  label: string;
  url: string;
  icon: { version: number } | { url: string } | null;
}

/** さぶろーの画像の上に重ねるもの。none: 画像だけ / headline: 名前と生後日数 / headline_line: それに一言も */
export type WidgetOverlay = "none" | "headline" | "headline_line";

/** ウィジェット用のさぶろーの画像の枚数の上限 */
export const WIDGET_IMAGE_MAX = 10;
/** ウィジェット用の画像の大きさの上限(画面側で長い辺を 1200px に縮め、JPEG にしてから送る) */
export const WIDGET_IMAGE_MAX_BYTES = 1_500_000;
export const WIDGET_IMAGE_MAX_SIDE = 1200;

export interface WidgetImageInfo {
  id: number;
  width: number;
  height: number;
  createdAt: string;
}

/** 設定の「ウィジェット」画面が読むもの(/api/core/widget) */
export interface WidgetSettingsResponse {
  key: { createdAt: string; lastUsedAt: string | null } | null;
  options: WidgetOptions;
  /** ウィジェットに出る項目とグラフ(宣言の一覧) */
  items: { featureName: string; label: string }[];
  charts: { featureName: string; label: string }[];
  /** 機能のパネル(Parameter に名前を書くと、その機能の画面になる) */
  panels: { featureName: string; label: string }[];
  /** ボタンのウィジェットのボタン(人ごと) */
  buttons: WidgetButton[];
}

const DEF_KEY_PATTERN = /^[a-z][a-z0-9]{1,30}$/;

/** 機能の宣言の誤り(feature.ts の検査から呼ぶ) */
/** 共通部分が Parameter に使う名前(機能のパネル・グラフには使えない) */
const RESERVED_PARAMETERS: readonly string[] = ["ボタン", "さぶろー", "グラフ"];

export function validateWidgetDef(def: FeatureWidgetDef): string[] {
  const errors: string[] = [];
  const keys = new Set<string>();
  for (const item of def.items ?? []) {
    if (!DEF_KEY_PATTERN.test(item.key)) errors.push(`ウィジェットの項目 "${item.key}" の名前は英小文字で始めてください`);
    if (keys.has(item.key)) errors.push(`ウィジェットの項目 "${item.key}" が重複しています`);
    if (!item.label.trim()) errors.push(`ウィジェットの項目 "${item.key}" の名前が空です`);
    keys.add(item.key);
  }
  const chartKeys = new Set<string>();
  for (const chart of def.charts ?? []) {
    if (!DEF_KEY_PATTERN.test(chart.key)) errors.push(`ウィジェットのグラフ "${chart.key}" の名前は英小文字で始めてください`);
    if (chartKeys.has(chart.key)) errors.push(`ウィジェットのグラフ "${chart.key}" が重複しています`);
    if (!chart.label.trim()) errors.push(`ウィジェットのグラフ "${chart.key}" の名前が空です`);
    chartKeys.add(chart.key);
  }
  const panelKeys = new Set<string>();
  for (const panel of def.panels ?? []) {
    if (!DEF_KEY_PATTERN.test(panel.key)) errors.push(`ウィジェットのパネル "${panel.key}" の名前は英小文字で始めてください`);
    if (panelKeys.has(panel.key)) errors.push(`ウィジェットのパネル "${panel.key}" が重複しています`);
    if (!panel.label.trim()) errors.push(`ウィジェットのパネル "${panel.key}" の名前が空です`);
    if (RESERVED_PARAMETERS.includes(panel.label.trim())) errors.push(`ウィジェットのパネルの名前「${panel.label}」は、共通部分が使っています`);
    panelKeys.add(panel.key);
  }
  return errors;
}

/** 合言葉に使う文字(読み間違えやすい 0/O、1/l/I を除く) */
const KEY_ALPHABET = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
/** 合言葉の長さ(57文字から32文字 = 約187ビット) */
export const WIDGET_KEY_LENGTH = 32;

/** 合言葉を作る(暗号用の乱数から。偏りが出ないよう、使えない値は捨てて引き直す) */
export function generateWidgetKey(randomBytes: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  const limit = Math.floor(256 / KEY_ALPHABET.length) * KEY_ALPHABET.length;
  let out = "";
  while (out.length < WIDGET_KEY_LENGTH) {
    for (const byte of randomBytes(64)) {
      if (byte >= limit) continue;
      out += KEY_ALPHABET[byte % KEY_ALPHABET.length];
      if (out.length === WIDGET_KEY_LENGTH) break;
    }
  }
  return out;
}

/** 合言葉の形の検査(サーバーに問い合わせる前に、明らかに違うものを弾く) */
export function looksLikeWidgetKey(value: string): boolean {
  return value.length === WIDGET_KEY_LENGTH && [...value].every((ch) => KEY_ALPHABET.includes(ch));
}

/** Scriptable の本体の目印(取得したものが本体か、ログイン画面などかを見分ける) */
export const WIDGET_SCRIPT_MARKER = "SABU6-WIDGET-SCRIPT";

/** Scriptable の本体を置く URL */
export const WIDGET_SCRIPT_PATH = "/api/widget/script.js";

/**
 * Scriptable に貼る数行。設定の「ウィジェット」画面が、開いている SABU6 の URL を入れて作る
 * (URL はリポジトリに書かない)。合言葉は含めない(本体が初回に聞いて、iPhone のキーチェーンに保存する)。
 * この数行はあとから自動で直せないので、なるべく何もしない形にしておく。
 * 保存した本体は importModule で読む。絶対パスで読めなかったときに備え、同じファイルを Function で読む予備を付ける。
 */
export function widgetLoaderCode(origin: string): string {
  return [
    "// SABU6 のウィジェット(この数行は書き換えないでください)",
    `const SABU6 = ${JSON.stringify(origin.replace(/\/+$/, ""))};`,
    'const fm = FileManager.local(), file = fm.joinPath(fm.libraryDirectory(), "sabu6-widget.js");',
    "try {",
    `  const r = new Request(SABU6 + ${JSON.stringify(WIDGET_SCRIPT_PATH)});`,
    '  r.headers = { "User-Agent": "SABU6-Widget" }; r.timeoutInterval = 15;',
    "  const code = await r.loadString();",
    `  if (r.response.statusCode === 200 && code.includes(${JSON.stringify(WIDGET_SCRIPT_MARKER)})) fm.writeString(file, code);`,
    "} catch (e) {}",
    "if (!fm.fileExists(file)) throw new Error(\"SABU6 に接続できませんでした。通信を確かめて、もう一度実行してください。\");",
    "let main;",
    "try { main = importModule(file).main; } catch (e) { const m = { exports: {} }; new Function(\"module\", \"exports\", fm.readString(file))(m, m.exports); main = m.exports.main; }",
    "await main({ origin: SABU6 });",
    "",
  ].join("\n");
}
