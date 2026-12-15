/**
 * 開発者向け設定の「休憩タイマーの通知(試作)」(2026-12-15)。
 * Durable Objects のアラームで、指定した秒数のあとに通知を送り、届く速さを数字で確かめる。
 * - 送るまで: 予定の時刻から、サーバーが送った時刻まで(サーバーの時計)
 * - 届くまで: サーバーが送った時刻から、iPhone が受け取った時刻まで。iPhone の時計で記録されるので、
 *   この画面を開いたときに測ったサーバーとのずれで直して出す(ずれの見積もりの誤差は、通信の往復の半分ほど)。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { TimerDeliveryInfo, TimerTestState } from "../../shared/api-types";
import { apiJson } from "../api";
import { errorMessage } from "./common";

const SECONDS = [10, 60, 90, 120, 240] as const;

function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)}秒`;
}

function clock(ms: number): string {
  return new Date(ms).toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function DeliveryRow({ d, offset }: { d: TimerDeliveryInfo; offset: number }) {
  const sendDelay = d.sentAt !== null ? d.sentAt - d.dueAt : null;
  const receiveDelay = d.sentAt !== null && d.receivedAt !== null ? d.receivedAt + offset - d.sentAt : null;
  return (
    <li className="timer-test__row">
      <span className="timer-test__time">{clock(d.dueAt)}</span>
      <span>{sendDelay === null ? "送信中" : seconds(sendDelay)}</span>
      <span>{receiveDelay === null ? "知らせなし" : seconds(Math.max(0, receiveDelay))}</span>
      <span className="timer-test__result">
        {d.devices > 0 ? `${d.sentOk}/${d.devices}台` : ""}
        {d.detail ? ` ${d.detail}` : ""}
      </span>
    </li>
  );
}

export function TimerTestPanel() {
  const [state, setState] = useState<TimerTestState | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  /** サーバーの時計 − この端末の時計(ミリ秒) */
  const offset = useRef(0);

  const load = useCallback(async () => {
    try {
      const before = Date.now();
      const r = await apiJson<TimerTestState>("/api/core/developer/timer");
      offset.current = r.serverNow - (before + Date.now()) / 2;
      setState(r);
    } catch (error) {
      setMessage(errorMessage(error));
    }
  }, []);

  useEffect(() => {
    void load();
    // ほかのアプリから戻ったときに、結果を読み直す
    const onVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [load]);

  // 予約中は残りの秒数を進め、予定の時刻を過ぎたら結果を読み直す
  const pendingAt = state?.pending?.fireAt ?? null;
  useEffect(() => {
    if (pendingAt === null) return;
    const tick = setInterval(() => setNow(Date.now()), 250);
    const reload = setTimeout(() => void load(), Math.max(0, pendingAt - offset.current - Date.now()) + 2500);
    return () => {
      clearInterval(tick);
      clearTimeout(reload);
    };
  }, [pendingAt, load]);

  const start = async (sec: number) => {
    setBusy(true);
    setMessage(null);
    try {
      await apiJson("/api/core/developer/timer", { method: "POST", body: JSON.stringify({ seconds: sec }) });
      setMessage(`${sec}秒後に送ります。ほかのアプリに移るか、画面を消して待ってください。`);
      await load();
    } catch (error) {
      setMessage(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    setBusy(true);
    try {
      await apiJson("/api/core/developer/timer", { method: "DELETE" });
      setMessage("取り消しました。");
      await load();
    } catch (error) {
      setMessage(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const left = pendingAt !== null ? Math.max(0, Math.ceil((pendingAt - offset.current - now) / 1000)) : null;
  return (
    <section className="panel">
      <h2>休憩タイマーの通知(試作)</h2>
      <p className="note">
        押した秒数のあとに、自分の端末すべてへ通知を送ります(Durable Objects のアラーム)。押し直すと、前の予約を置き換えます。
        通知を避ける時間帯でも送り、通知の一覧には残しません。
      </p>
      {state && !state.available && <p className="note note--warn">この環境では Durable Objects が使えません。</p>}
      <div className="buttons">
        {SECONDS.map((sec) => (
          <button key={sec} type="button" disabled={busy || !state?.available} onClick={() => void start(sec)}>
            {sec}秒
          </button>
        ))}
        {pendingAt !== null && (
          <button type="button" className="button--secondary" disabled={busy} onClick={() => void cancel()}>
            取り消す
          </button>
        )}
      </div>
      {left !== null && <p className="timer-test__left">あと {left} 秒({clock(pendingAt! - offset.current)} に送ります)</p>}
      {message && <p className="message">{message}</p>}
      <h3 className="timer-test__heading">これまでの結果(新しい順)</h3>
      <ul className="timer-test">
        <li className="timer-test__row timer-test__row--head">
          <span>予定</span>
          <span>送るまで</span>
          <span>届くまで</span>
          <span>端末</span>
        </li>
        {state?.deliveries.map((d) => <DeliveryRow key={d.id} d={d} offset={offset.current} />)}
      </ul>
      {state && state.deliveries.length === 0 && <p className="note">まだありません。</p>}
      <p className="note">
        「届くまで」は、通知を受け取った iPhone が知らせてきた時刻から出します(複数の端末なら最初の1台)。「知らせなし」は、
        受け取っていないか、受け取ったが知らせを返せなかったときです。音や、ロック画面・ほかのアプリを使っているときの出方は、実機で見て確かめてください。
      </p>
    </section>
  );
}
