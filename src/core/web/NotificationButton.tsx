/**
 * ホームの左上の通知ボタン(2026-12-01 ユーザー決定)。キャラクターの画像(設定の「アイコン」で登録)を出し、
 * 登録が無ければ標準のベルの絵を出す。未読の数を右上に小さく出す(10件以上は「9+」)。
 */
import { useState } from "react";
import { NOTIFICATIONS_PATH } from "../shared/feature";
import { unreadLabel } from "../shared/notification-list";
import { Link } from "./router";

function BellIcon() {
  return (
    <svg className="notify-button__bell" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 3a6 6 0 0 0-6 6v3.6L4.3 15.5A1 1 0 0 0 5.2 17h13.6a1 1 0 0 0 .9-1.5L18 12.6V9a6 6 0 0 0-6-6Z" />
      <path d="M9.5 19a2.5 2.5 0 0 0 5 0" />
    </svg>
  );
}

/** imageUrl: キャラクターの画像。null は未登録(ベルの絵)、undefined は読み込み中(絵がちらつかないよう、何も出さない) */
export function NotificationButton({ unread, imageUrl }: { unread: number; imageUrl: string | null | undefined }) {
  const [failed, setFailed] = useState(false);
  const label = unreadLabel(unread);
  return (
    <Link href={NOTIFICATIONS_PATH} className="notify-button" aria-label={label ? `通知(未読${unread}件)` : "通知"}>
      {imageUrl === undefined ? (
        <span className="notify-button__placeholder" />
      ) : imageUrl && !failed ? (
        <img className="notify-button__image" src={imageUrl} alt="" width={34} height={34} onError={() => setFailed(true)} />
      ) : (
        <BellIcon />
      )}
      {label && <span className="notify-button__count">{label}</span>}
    </Link>
  );
}
