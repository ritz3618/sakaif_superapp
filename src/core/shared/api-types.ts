/** サーバーと画面がやり取りするデータの型(共通部分のAPI)。 */

export interface MeResponse {
  email: string;
  displayName: string | null;
}

export interface HomeCard {
  id: string;
  name: string;
  kind: "internal" | "external";
  /** internal: "/<機能ID>/" / external: 外部のURL */
  href: string;
  iconUrl: string;
  color: string;
  /** 機能が返す1行の要約(無ければ null) */
  summary: string | null;
}

export interface HomeResponse {
  appName: string;
  cards: HomeCard[];
  /** 通知の一覧の未読の数 */
  unreadNotifications: number;
  /** キャラクター(通知ボタン)の画像の URL。登録が無ければ null(標準のベルの絵を出す) */
  characterUrl: string | null;
}

export interface PushSubscriptionInfo {
  id: number;
  /** 送信先サービスのホスト名だけ(URL全体は返さない) */
  service: string;
  deviceLabel: string | null;
  /** 登録したときの開き方("app" または "browser"。古い登録は null) */
  appContext: string | null;
  createdAt: string;
  lastSuccessAt: string | null;
  lastError: string | null;
  /** この端末自身の登録か */
  isThisDevice: boolean;
}

export interface PushTestResult {
  sent: number;
  failed: number;
  removed: number;
  details: { service: string; status: number | null; error?: string }[];
}

export interface JobStatus {
  featureId: string;
  featureName: string;
  consecutiveFailures: number;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastError: string | null;
}

export interface StatusResponse {
  lastCronAt: string | null;
  serverTime: string;
  jobs: JobStatus[];
}

/** 通知の一覧の1件(その人に送れた通知だけ。2026-12-01 ユーザー決定) */
export interface NotificationListItem {
  id: number;
  /** 送った機能の表示名(共通部分の通知はアプリの名前) */
  featureName: string;
  /** 機能の色(#RRGGBB) */
  color: string;
  title: string;
  body: string;
  /** 「開く」ボタンの行き先(無ければボタンを出さない) */
  url: string | null;
  /** 「開く」ボタンの文字(例: 「〇〇を開く」「設定を開く」) */
  linkLabel: string | null;
  createdAt: string;
}

export interface NotificationListResponse {
  items: NotificationListItem[];
  /** 一覧を開く前の既読の位置(これより大きい ID は、開いた時点で未読だったもの) */
  lastSeenId: number;
  /** さらに古い通知があるか */
  hasMore: boolean;
}

export interface HomeOrderItem {
  id: string;
  name: string;
  iconUrl: string;
}

export interface IconTargetInfo {
  id: string;
  name: string;
  /** "app" は本体 */
  isApp: boolean;
  iconUrl: string;
  /** "upload"(登録した画像)または "default"(既定のアイコン) */
  source: "upload" | "default";
}

export interface IconUploadRequest {
  /** 180×180 の PNG(base64) */
  png180: string;
  /** 192×192 の PNG(base64) */
  png192: string;
}

/** 予約した通知の、送った結果の1件(開発者向け設定の「休憩タイマーの通知の試作」) */
export interface TimerDeliveryInfo {
  id: string;
  /** 送る予定だった時刻(ミリ秒、サーバーの時計) */
  dueAt: number;
  /** 送った時刻(ミリ秒、サーバーの時計)。まだなら null */
  sentAt: number | null;
  /** 送れた端末の数 / 送ろうとした端末の数 */
  sentOk: number;
  devices: number;
  /** 送れなかった理由など */
  detail: string | null;
  /** 端末が受け取った時刻(ミリ秒、iPhone の時計)。受け取りの知らせが来ていなければ null */
  receivedAt: number | null;
}

export interface TimerTestState {
  /** Durable Object が使えるか(wrangler.jsonc の設定が無い環境では false) */
  available: boolean;
  /** 予約中の試験の通知(無ければ null) */
  pending: { fireAt: number } | null;
  deliveries: TimerDeliveryInfo[];
  /** 応答を作った時刻(ミリ秒、サーバーの時計)。画面が iPhone の時計とのずれを見積もるのに使う */
  serverNow: number;
}
