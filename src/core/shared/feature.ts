import { FEATURE_NOTIFY_KEY, validateSettingDefs, type SettingDef } from "./settings";
import { validateWidgetDef, type FeatureWidgetDef } from "./widget";

/**
 * 機能(スーパーアプリに載せる1つのアプリ)の宣言。
 * サーバーと画面の両方から読むので、ここには実行環境に依存するコードを書かない。
 */

export type FeatureKind = "internal" | "external";

export interface FeatureNotificationType {
  /** 機能の中で一意な通知の種類(例: "reminder_due") */
  type: string;
  /** 設定画面や履歴に出す名前 */
  label: string;
}

/** 共通データ(core_records)の出どころの宣言。宣言した機能だけが書き込める。読み出しはどの機能からもできる。 */
export interface FeatureDataSource {
  /** アプリ全体で一意な名前(英小文字・数字・._-) */
  id: string;
  /** 表示名(例: 「ぴよログの記録」) */
  label: string;
  description?: string;
}

export interface FeatureMeta {
  /** 英小文字で始まる英小文字・数字(2〜31文字)。URLのパスと、D1のテーブル名の接頭辞に使う。 */
  id: string;
  /** 表示名 */
  name: string;
  /** ホーム画面に追加したときの短い名前(省略時は name) */
  shortName?: string;
  /** internal: このアプリの中の機能 / external: 外部のURL(GASなど)を開くリンク */
  kind: FeatureKind;
  /** kind が external のときの移動先 */
  url?: string;
  /** 既定アイコンの背景色(#RRGGBB) */
  color: string;
  /** ホームでの既定の並び順(小さいほど前) */
  order: number;
  /** この機能が送る通知の種類。1つ以上あると、設定画面に「通知を受け取る」が自動で付く。 */
  notifications?: FeatureNotificationType[];
  /** この機能の設定項目。宣言すると、設定画面に自動で出る。 */
  settings?: SettingDef[];
  /** この機能が書き込む共通データの出どころ(ほかの機能と使い回したいデータ) */
  dataSources?: FeatureDataSource[];
  /**
   * 機能の画面の上(共通ヘッダー)に出す、外部のアプリを開くボタン(例: 記録を入力するアプリ)。
   * url は https。iPhone では、アプリ側が登録したリンク(ユニバーサルリンク)なら、押すとそのアプリが立ち上がる。
   */
  headerLink?: {
    /** ボタンの名前(アイコンがあるときは、読み上げと、アイコンを読めなかったときの表示に使う) */
    label: string;
    url: string;
    /** ボタンに出すアイコンの画像(https)。省略すると、名前の文字を出す */
    icon?: string;
  };
  /**
   * 機能の画面に置く画像(キャラクターなど)。設定の「アイコン」に並び、夫婦のどちらかが好きな画像を登録できる
   * (リポジトリには置かない)。画面では featureImageUrl(機能ID, id) で読む。登録が無ければ 404 になるので、画面は既定の表示に切り替える。
   */
  images?: { id: string; label: string }[];
  /**
   * iPhone のウィジェット(Scriptable)に載せる項目とグラフ。値は server.ts の widget(ctx) で返す。
   * 項目は全機能を通して order の順に並び、ロック画面は上から3つ、ホーム画面の中サイズは4つを出す。
   * グラフは、Scriptable のウィジェットの「Parameter」に label を書くと、そのグラフを出す。
   */
  widget?: FeatureWidgetDef;
}

const DATA_SOURCE_PATTERN = /^[a-z][a-z0-9._-]{1,40}$/;

/** 機能のIDに使えない名前(共通部分がパスとして使っているもの) */
export const RESERVED_FEATURE_IDS: readonly string[] = [
  "api",
  "app",
  "assets",
  "core",
  "index",
  "notifications",
  "pwa",
  "settings",
  "sw",
];

export const FEATURE_ID_PATTERN = /^[a-z][a-z0-9]{1,30}$/;
const COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

/** 機能の宣言を書くための関数(型を付けるだけで、何もしない)。 */
export function defineFeature<T extends FeatureMeta | FeatureMeta[]>(definition: T): T {
  return definition;
}

/** 通知の一覧の画面のパス(ホームの左上の通知ボタンから開く) */
export const NOTIFICATIONS_PATH = "/notifications/";

/** 機能のホームのパス(例: "/<機能ID>/") */
export function featurePath(id: string): string {
  return `/${id}/`;
}

/**
 * 機能の設定画面のパス(例: "/<機能ID>/settings/")。
 * 機能の画面の中の "/settings/" は、共通部分が使う(機能は、このパスを自分の画面に使わない)。
 */
export const FEATURE_SETTINGS_SUBPATH = "/settings/";

export function featureSettingsPath(id: string): string {
  return `/${id}${FEATURE_SETTINGS_SUBPATH}`;
}

/** 画面の上の、外部のアプリを開くボタン(headerLink)のアイコンの ID(設定の「アイコン」で登録する) */
export function headerLinkIconId(featureId: string): string {
  return `${featureId}-link`;
}

/** 機能の画像(images)の、アイコンとしての ID */
export function featureImageId(featureId: string, imageId: string): string {
  return `${featureId}-img-${imageId}`;
}

/** 機能の画像(images)の URL(180×180 の PNG。登録が無ければ 404) */
export function featureImageUrl(featureId: string, imageId: string): string {
  return `/pwa/${featureImageId(featureId, imageId)}/icon-180.png?custom=1`;
}

const IMAGE_ID_PATTERN = /^[a-z][a-z0-9]{1,20}$/;

/** 宣言の誤りを、メッセージの配列で返す(空なら問題なし)。 */
export function validateFeatures(features: readonly FeatureMeta[]): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  const sources = new Map<string, string>();
  const chartLabels = new Map<string, string>();
  for (const f of features) {
    // グラフとパネルは、どちらも Parameter に名前を書いて選ぶので、名前は全部を通して一意にする
    for (const def of [...(f.widget?.charts ?? []), ...(f.widget?.panels ?? [])]) {
      const owner = chartLabels.get(def.label);
      if (owner) errors.push(`ウィジェットのグラフ・パネルの名前「${def.label}」を、機能 "${owner}" と "${f.id}" の両方が使っています`);
      chartLabels.set(def.label, f.id);
    }
    for (const ds of f.dataSources ?? []) {
      if (!DATA_SOURCE_PATTERN.test(ds.id)) errors.push(`機能 "${f.id}" の共通データの名前 "${ds.id}" は英小文字で始めてください`);
      const owner = sources.get(ds.id);
      if (owner) errors.push(`共通データ "${ds.id}" を、機能 "${owner}" と "${f.id}" の両方が宣言しています`);
      sources.set(ds.id, f.id);
    }
  }
  for (const f of features) {
    if (!FEATURE_ID_PATTERN.test(f.id)) {
      errors.push(`機能ID "${f.id}" は、英小文字で始まる英小文字・数字(2〜31文字)にしてください`);
    }
    if (RESERVED_FEATURE_IDS.includes(f.id)) {
      errors.push(`機能ID "${f.id}" は予約済みのため使えません`);
    }
    if (seen.has(f.id)) {
      errors.push(`機能ID "${f.id}" が重複しています`);
    }
    seen.add(f.id);
    if (!f.name.trim()) {
      errors.push(`機能 "${f.id}" の表示名が空です`);
    }
    if (!COLOR_PATTERN.test(f.color)) {
      errors.push(`機能 "${f.id}" の色 "${f.color}" は #RRGGBB 形式にしてください`);
    }
    if (f.headerLink && (!/^https:\/\//.test(f.headerLink.url) || (f.headerLink.icon && !/^https:\/\//.test(f.headerLink.icon)))) {
      errors.push(`${f.id}: headerLink の url と icon は https で始めてください`);
    }
    const imageIds = new Set<string>();
    for (const image of f.images ?? []) {
      if (!IMAGE_ID_PATTERN.test(image.id)) errors.push(`機能 "${f.id}" の画像の ID "${image.id}" は英小文字で始まる英小文字・数字にしてください`);
      if (imageIds.has(image.id)) errors.push(`機能 "${f.id}" の画像の ID "${image.id}" が重複しています`);
      imageIds.add(image.id);
    }
    if (f.kind === "external" && !f.url) {
      errors.push(`外部リンクの機能 "${f.id}" に url がありません`);
    }
    for (const e of validateSettingDefs(f.settings ?? [])) errors.push(`機能 "${f.id}": ${e}`);
    for (const e of validateWidgetDef(f.widget ?? {})) errors.push(`機能 "${f.id}": ${e}`);
    if ((f.settings ?? []).some((d) => d.key === FEATURE_NOTIFY_KEY)) {
      errors.push(`機能 "${f.id}": 設定のキー "${FEATURE_NOTIFY_KEY}" は共通部分が使うため、使えません`);
    }
    const types = new Set<string>();
    for (const n of f.notifications ?? []) {
      if (types.has(n.type)) {
        errors.push(`機能 "${f.id}" の通知の種類 "${n.type}" が重複しています`);
      }
      types.add(n.type);
    }
  }
  return errors;
}
