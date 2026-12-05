/**
 * 通知の一覧(ホームの左上の通知ボタンから開く。引き継ぎメモ 11 節、2026-12-01 ユーザー決定)。
 * - その人に送れた通知を、日付の見出しの下に新しい順に並べる(タイトル・機能の色と名前・時刻)。
 * - 行を押すと、その場で広がって本文と「〇〇を開く」ボタンが出る。
 * - 開いた時点で全部を既読にする。未読だった行には、この画面にいる間だけ「新」を付ける。
 */
import { useEffect, useState } from "react";
import type { NotificationListItem, NotificationListResponse } from "../shared/api-types";
import { apiJson, postJson } from "./api";
import { Header, HOME_BACK } from "./Header";
import { groupByDay, jstTimeOf } from "../shared/notification-list";
import { Link } from "./router";

function Row({ item, isNew, open, onToggle }: { item: NotificationListItem; isNew: boolean; open: boolean; onToggle: () => void }) {
  return (
    <li className={`notify-item${open ? " notify-item--open" : ""}`} style={{ ["--item-color" as string]: item.color }}>
      <button type="button" className="notify-item__head" aria-expanded={open} onClick={onToggle}>
        <span className="notify-item__title">
          {item.title}
          {isNew && <span className="notify-item__new">新</span>}
        </span>
        <span className="notify-item__meta">
          <span className="notify-item__dot" aria-hidden="true" />
          {item.featureName}・{jstTimeOf(item.createdAt)}
        </span>
      </button>
      {open && (
        <div className="notify-item__detail">
          <p className="notify-item__body">{item.body}</p>
          {item.url && item.linkLabel && (
            <Link href={item.url} className="notify-item__link">
              {item.linkLabel}
            </Link>
          )}
        </div>
      )}
    </li>
  );
}

export function NotificationsPage() {
  const [items, setItems] = useState<NotificationListItem[] | null>(null);
  const [seenBefore, setSeenBefore] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    apiJson<NotificationListResponse>("/api/core/notifications")
      .then((res) => {
        setItems(res.items);
        setSeenBefore(res.lastSeenId);
        setHasMore(res.hasMore);
        const newest = res.items[0]?.id ?? 0;
        // 開いた時点で全部を既読にする(失敗しても一覧は見られる。次に開いたときにまた既読にする)
        if (newest > res.lastSeenId) {
          postJson("/api/core/notifications/seen", { id: newest }).catch(() => undefined);
        }
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  const loadMore = async () => {
    const last = items?.at(-1);
    if (!last) return;
    setLoadingMore(true);
    try {
      const res = await apiJson<NotificationListResponse>(`/api/core/notifications?before=${last.id}`);
      setItems((prev) => [...(prev ?? []), ...res.items]);
      setHasMore(res.hasMore);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoadingMore(false);
    }
  };

  const now = Date.now();
  return (
    <div className="page">
      <Header title="通知" back={HOME_BACK} />
      <main className="notify-list-page">
        {error && <p className="message message--error">{error}</p>}
        {!items && !error && <p className="message">読み込み中…</p>}
        {items?.length === 0 && <p className="message">まだ通知はありません。届いた通知は、ここに90日分残ります。</p>}
        {items &&
          groupByDay(items, now).map((group) => (
            <section key={group.heading} className="notify-group">
              <h2 className="notify-group__heading">{group.heading}</h2>
              <ul className="notify-list">
                {group.items.map((item) => (
                  <Row
                    key={item.id}
                    item={item}
                    isNew={item.id > seenBefore}
                    open={openId === item.id}
                    onToggle={() => setOpenId((id) => (id === item.id ? null : item.id))}
                  />
                ))}
              </ul>
            </section>
          ))}
        {hasMore && (
          <button type="button" className="button--secondary notify-more" disabled={loadingMore} onClick={loadMore}>
            {loadingMore ? "読み込み中…" : "もっと見る"}
          </button>
        )}
      </main>
    </div>
  );
}
