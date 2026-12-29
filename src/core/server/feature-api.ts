/**
 * 機能のサーバー側が使ってよい、共通部分の入口。
 * 機能のコード(src/features/<機能>/server.ts)は、core/server の中ではこのファイルだけを読み込む。
 */
import type { Context, Hono } from "hono";
import type { FeatureMeta } from "../shared/feature";
import type { AppBindings, Env, User } from "./env";
import type { NotifyRequest, NotifyUserResult } from "./notify";
import type { SharedData } from "./data";
import type { FeatureSettings } from "./settings";
import type { MessageSet } from "../shared/messages";
import type { FeatureWidgetData } from "../shared/widget";

export type { AppBindings, Env, User } from "./env";
export type { NotifyRequest, NotifyUserResult, NotifyOutcome } from "./notify";
export type { FeatureSettings } from "./settings";
export type { DataAggregate, DataQuery, DataRecord, DataRecordInput, SharedData, SnapshotResult } from "./data";
export * from "./time";
/** 定期処理の失敗を、エラー通知の {内容} と {対処} つきで知らせる */
export { JobError, type JobErrorHint } from "./job-error";
/** base64 の変換(署名などに使う) */
export { bytesToBase64 } from "./encoding";
/** SwitchBot の接続(トークンは共通の設定にあり、どの機能からも使える) */
export {
  listDevices,
  parseDevices,
  parseRemotes,
  readDeviceLists,
  readSwitchBotCredentials,
  sendSwitchBotCommand,
  SwitchBotError,
  switchBotGet,
  type SwitchBotCommand,
  type SwitchBotCredentials,
  type SwitchBotDevice,
  type SwitchBotRemote,
} from "./switchbot";
/**
 * 予約した通知(Durable Objects のアラームで、指定した秒数のあとに送る。休憩のタイマーなど)。
 * 通知を避ける時間帯と通知の一覧は通さない。本人が機能の通知をオフにしていれば予約しない。
 */
export { scheduleFeatureTimer, cancelFeatureTimer, type FeatureTimerRequest } from "./timer/feature-timers";

/** 画面からのリクエストを処理するときに渡される情報 */
export interface FeatureRequestContext {
  env: Env;
  db: D1Database;
  user: User;
  feature: FeatureMeta;
  /** この機能の設定(feature.ts の settings で宣言したもの) */
  settings: FeatureSettings;
  /** 共通データ。どの出どころも読める。書けるのは、この機能が dataSources で宣言したものだけ。 */
  data: SharedData;
}

/** 定期実行(5分おき)のときに渡される情報 */
export interface FeatureJobContext {
  env: Env;
  db: D1Database;
  feature: FeatureMeta;
  /** この定期実行の予定時刻 */
  scheduledAt: Date;
  settings: FeatureSettings;
  /** 共通データ(読み出しは自由、書き込みは宣言した出どころだけ) */
  data: SharedData;
  /**
   * 通知を送る。オン/オフ、通知を避ける時間帯、重複防止、履歴は共通部分が処理する。
   * 時間帯の間は送られず outcome が "deferred_quiet" になる。次の定期実行で同じ判定をすれば、明けたときに送られる。
   * 文面の型(messages)がある種類は values(差し込む値)を渡す。型が無い種類は title と body を渡す。
   */
  notify(request: NotifyRequest): Promise<NotifyUserResult[]>;
}

export interface FeatureServer {
  /**
   * 通知の文面の型(src/features/<フォルダ>/messages.ts の defineMessages)。キーは feature.ts の notifications の type。
   * 型がある種類は、notify に values を渡すと、共通部分がタイトルと本文を組み立てる。
   */
  messages?: MessageSet;
  /**
   * /api/f/<機能ID>/ の下に、この機能のAPIを追加する(ログイン済みのリクエストだけが届く)。
   * ハンドラーの中では c.get("user") でログイン中のユーザーを取れる。
   * 設定は featureContext(c) で取る。
   */
  routes?: (app: Hono<AppBindings>, feature: FeatureMeta) => void;
  /**
   * /api/open/<機能ID>/ の下に、Cloudflare Access の外に置く口を追加する(ログイン確認を通らない。iPhone のショートカットや
   * Claude のコネクタなど、ログイン画面を通れないところから呼ぶため)。
   * 共通部分は、だれからのリクエストかを確かめない。機能が自分で、長い合言葉などで確かめること。
   * 確かめた人の情報は openFeatureContext(c, userId) で取る。返す値は最小限にする。
   * Access の設定で、パス api/open/* を対象から外す必要がある(手順は docs/cloudflare-setup.md)。
   */
  publicRoutes?: (app: Hono<AppBindings>, feature: FeatureMeta) => void;
  /**
   * iPhone のウィジェットに載せる値(feature.ts の widget で宣言した項目とグラフ)。
   * ウィジェットが更新するたびに呼ばれる(1人あたり1時間に数回)。ctx.user は、ウィジェットの合言葉の持ち主。
   * 返す値は最小限にする(合言葉で守っているが、Cloudflare Access の外にある口から返すため)。
   */
  widget?: (ctx: FeatureRequestContext, now: Date) => Promise<FeatureWidgetData | null>;
  /** ホームのカードに出す1行の要約 */
  homeSummary?: (ctx: FeatureRequestContext) => Promise<string | null>;
  /**
   * 外部のアプリを開く機能(kind: "external")で、押したときの行き先を、その場で組み立てる
   * (使う人ごとに違う URL や、設定画面に保存した秘密の値を含む URL など)。
   * null を返すと、その機能の設定画面を開く(必要な設定がまだ無いとき)。
   */
  openUrl?: (ctx: FeatureRequestContext) => Promise<string | null>;
  /** 定期実行の処理。1つの機能が失敗しても、他の機能は止まらない。 */
  scheduled?: {
    run(ctx: FeatureJobContext): Promise<void>;
    /** 連続でこの回数だけ失敗したら、エラー通知を送る(既定は6回 = 約30分) */
    alertAfterFailures?: number;
  };
}

/** ログインしたことのある家族(ユーザー)の一覧。メールアドレスは返さない(画面に出す名前と ID だけ) */
export interface FamilyUser {
  id: number;
  displayName: string | null;
  /** ログインのメールアドレス(名前が無いときの呼び名を作るのに使う。画面にそのまま出さない) */
  email: string;
}

/** ログインしたことのある家族(ユーザー)を、登録順に返す。人ごとの記録の一覧やタブを作るときに使う */
export async function listFamilyUsers(db: D1Database): Promise<FamilyUser[]> {
  const rows = await db.prepare("SELECT id, display_name, email FROM core_users ORDER BY id").all<{ id: number; display_name: string | null; email: string }>();
  return rows.results.map((r) => ({ id: r.id, displayName: r.display_name, email: r.email }));
}

/** 機能のAPIのハンドラーの中で、ログイン中のユーザー・設定などをまとめて取り出す。 */
export function featureContext(c: Context<AppBindings>): FeatureRequestContext {
  return c.get("featureContext") as FeatureRequestContext;
}

/**
 * Access の外の口(publicRoutes)のハンドラーの中で、機能が確かめた人(userId)として、設定などをまとめて取り出す。
 * その人がいなければ null。
 */
export async function openFeatureContext(c: Context<AppBindings>, userId: number): Promise<FeatureRequestContext | null> {
  const make = c.get("openContext") as ((userId: number) => Promise<FeatureRequestContext | null>) | undefined;
  if (!make) throw new Error("openFeatureContext は publicRoutes の中だけで使えます");
  return make(userId);
}

/** 機能のサーバー側の宣言を書くための関数(型を付けるだけ)。 */
export function defineFeatureServer(server: FeatureServer): FeatureServer {
  return server;
}
