/** Worker が受け取る設定とバインディング。秘密情報はここに値を書かず、Cloudflare 側で設定する。 */
import type { NotificationTimer } from "./timer/notification-timer";

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  /** 予約した通知を送る Durable Object(timer/notification-timer.ts。wrangler.jsonc の durable_objects) */
  TIMERS?: DurableObjectNamespace<NotificationTimer>;
  /** "access"(本番、Cloudflare Access)または "dev"(ローカル開発のみ) */
  AUTH_MODE?: string;
  /** 例: https://<チーム名>.cloudflareaccess.com(ダッシュボードの変数で設定) */
  ACCESS_TEAM_DOMAIN?: string;
  /** Access アプリケーションの AUD タグ(ダッシュボードの変数で設定) */
  ACCESS_AUD?: string;
  /** dev モードで使うメールアドレス(.dev.vars でのみ設定) */
  DEV_USER_EMAIL?: string;
}

export interface User {
  id: number;
  email: string;
  displayName: string | null;
}

/** Hono に渡す型 */
export interface AppBindings {
  Bindings: Env;
  Variables: {
    user: User;
    /** 機能のAPI(/api/f/<機能ID>/...)の中だけで使う。feature-api の featureContext(c) で取り出す。 */
    featureContext: unknown;
    /** Access の外の口(/api/open/<機能ID>/...)の中だけで使う。feature-api の openFeatureContext(c, userId) で使う。 */
    openContext: unknown;
  };
}
