/**
 * Access の外の口(/api/open/<機能ID>/...)で使う、人ごとの合言葉(手順5・6、引き継ぎメモ 13-6・13-11)。
 * - weight: iPhone のショートカットが体重を送るとき
 * - mcp: Claude のコネクタ(写真登録)が呼ぶとき
 * 合言葉は 32 バイトの乱数(約256ビット)。保存するのは SHA-256 だけで、作った直後に1回だけ画面に出す。
 * 送り方は、どちらも「Authorization: Bearer <合言葉>」(Claude のコネクタの「API キー」の送り方に合わせた)。
 * ウィジェットの合言葉とは別にする(用途ごとに無効にできるように。漏れたときに広がらないように)。
 */

export const KEY_PURPOSES = ["weight", "mcp"] as const;
export type KeyPurpose = (typeof KEY_PURPOSES)[number];

const KEY_PREFIX = "sabu6_";
const KEY_PATTERN = /^sabu6_[A-Za-z0-9_-]{43}$/;
/** 「最後に使われた時刻」の書き込みは、1時間に1回まで(D1 の書き込みを抑える) */
const LAST_USED_INTERVAL_MS = 60 * 60 * 1000;

export function isKeyPurpose(value: unknown): value is KeyPurpose {
  return typeof value === "string" && (KEY_PURPOSES as readonly string[]).includes(value);
}

function base64Url(bytes: Uint8Array): string {
  let text = "";
  for (const b of bytes) text += String.fromCharCode(b);
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function generateAccessKey(randomBytes: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  return KEY_PREFIX + base64Url(randomBytes(32));
}

export async function hashAccessKey(key: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Authorization: Bearer の値を取り出す。形が違えば null */
export function bearerKey(header: string | undefined | null): string | null {
  const m = /^Bearer\s+(\S+)\s*$/i.exec(header ?? "");
  return m && KEY_PATTERN.test(m[1]!) ? m[1]! : null;
}

/** 合言葉を作る(作り直すと、前の合言葉は使えなくなる)。作った合言葉を返す(保存はしない) */
export async function issueAccessKey(db: D1Database, userId: number, purpose: KeyPurpose, now = new Date()): Promise<string> {
  const key = generateAccessKey();
  await db
    .prepare(
      `INSERT INTO meal_access_keys (user_id, purpose, key_hash, created_at, last_used_at) VALUES (?, ?, ?, ?, NULL)
       ON CONFLICT(user_id, purpose) DO UPDATE SET key_hash = excluded.key_hash, created_at = excluded.created_at, last_used_at = NULL`,
    )
    .bind(userId, purpose, await hashAccessKey(key), now.toISOString())
    .run();
  return key;
}

export async function revokeAccessKey(db: D1Database, userId: number, purpose: KeyPurpose): Promise<void> {
  await db.prepare("DELETE FROM meal_access_keys WHERE user_id = ? AND purpose = ?").bind(userId, purpose).run();
}

export interface AccessKeyStatus {
  purpose: KeyPurpose;
  createdAt: string;
  lastUsedAt: string | null;
}

export async function accessKeyStatus(db: D1Database, userId: number): Promise<AccessKeyStatus[]> {
  const rows = await db
    .prepare("SELECT purpose, created_at, last_used_at FROM meal_access_keys WHERE user_id = ? ORDER BY purpose")
    .bind(userId)
    .all<{ purpose: string; created_at: string; last_used_at: string | null }>();
  return rows.results
    .filter((r): r is typeof r & { purpose: KeyPurpose } => isKeyPurpose(r.purpose))
    .map((r) => ({ purpose: r.purpose, createdAt: r.created_at, lastUsedAt: r.last_used_at }));
}

/** 合言葉の持ち主(ユーザーID)。見つからなければ null。最後に使われた時刻も(1時間に1回まで)更新する */
export async function userForAccessKey(db: D1Database, purpose: KeyPurpose, key: string | null, now = new Date()): Promise<number | null> {
  if (!key || !KEY_PATTERN.test(key)) return null;
  const row = await db
    .prepare("SELECT user_id, last_used_at FROM meal_access_keys WHERE key_hash = ? AND purpose = ?")
    .bind(await hashAccessKey(key), purpose)
    .first<{ user_id: number; last_used_at: string | null }>();
  if (!row) return null;
  if (!row.last_used_at || now.getTime() - Date.parse(row.last_used_at) >= LAST_USED_INTERVAL_MS) {
    await db
      .prepare("UPDATE meal_access_keys SET last_used_at = ? WHERE user_id = ? AND purpose = ?")
      .bind(now.toISOString(), row.user_id, purpose)
      .run();
  }
  return row.user_id;
}
