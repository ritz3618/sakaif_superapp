/**
 * 設定画面の、Access の外の口の合言葉(人ごと。手順5・6)。
 * - 体重: iPhone のショートカットで、ヘルスケアの体重を送る(13-6)。同じ合言葉で、歩数・歩行の距離・アクティブエネルギーも送れる(2026-12-09)
 * - 写真登録: Claude のコネクタから、栄養成分表示の値を登録する(13-11)
 * 合言葉は作った直後に1回だけ出す(サーバーには SHA-256 しか残らない)。作り直すと、前の合言葉は使えなくなる。
 */
import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { FeatureScreenProps } from "../../../core/web/feature-api";
import { errorText } from "./format";

type Purpose = "weight" | "mcp";

interface KeyStatus {
  purpose: Purpose;
  createdAt: string;
  lastUsedAt: string | null;
}

const when = (iso: string) =>
  new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="button--secondary button--small"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          window.setTimeout(() => setDone(false), 2000);
        } catch {
          window.prompt("コピーしてください", text);
        }
      }}
    >
      {done ? "コピーしました" : label}
    </button>
  );
}

export function AccessKeys({ apiFetch, featureId }: Pick<FeatureScreenProps, "apiFetch"> & { featureId: string }) {
  const [keys, setKeys] = useState<KeyStatus[] | null>(null);
  const [fresh, setFresh] = useState<{ purpose: Purpose; key: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const base = `${window.location.origin}/api/open/${featureId}`;

  const call = useCallback(
    async (path: string, init?: RequestInit) => {
      try {
        const response = await apiFetch(path, init);
        const body = (await response.json()) as { keys: KeyStatus[]; key?: string };
        setKeys(body.keys);
        setError(null);
        return body;
      } catch (e) {
        setError(errorText(e));
        return null;
      }
    },
    [apiFetch],
  );

  useEffect(() => {
    void call("/keys");
  }, [call]);

  const issue = async (purpose: Purpose) => {
    const exists = keys?.some((k) => k.purpose === purpose);
    if (exists && !window.confirm("作り直すと、今の合言葉は使えなくなります(貼り直しが必要です)。作り直しますか?")) return;
    const body = await call(`/keys/${purpose}`, { method: "POST" });
    if (body?.key) setFresh({ purpose, key: body.key });
  };
  const revoke = async (purpose: Purpose) => {
    if (!window.confirm("合言葉を無効にしますか?(ショートカットやコネクタから使えなくなります)")) return;
    await call(`/keys/${purpose}`, { method: "DELETE" });
    if (fresh?.purpose === purpose) setFresh(null);
  };

  const block = (purpose: Purpose, title: string, url: string, steps: ReactNode) => {
    const status = keys?.find((k) => k.purpose === purpose);
    return (
      <div className="meal-key">
        <h4 className="meal-key__title">{title}</h4>
        <p className="note">
          {status
            ? `合言葉: 作成 ${when(status.createdAt)} ・ 最後に使われた日時 ${status.lastUsedAt ? when(status.lastUsedAt) : "まだ使われていません"}`
            : "合言葉: まだありません"}
        </p>
        <div className="buttons">
          <button type="button" className="button--small" onClick={() => void issue(purpose)}>
            {status ? "合言葉を作り直す" : "合言葉を作る"}
          </button>
          {status && (
            <button type="button" className="button--secondary button--small meal-danger" onClick={() => void revoke(purpose)}>
              無効にする
            </button>
          )}
        </div>
        {fresh?.purpose === purpose && (
          <div className="meal-key__fresh">
            <p className="note">この合言葉は、今だけ表示します。下の手順で貼り付けるまで、この画面を開いたままにしてください。チャットなどには貼らないでください。</p>
            <code className="meal-key__code">{fresh.key}</code>
            <CopyButton text={fresh.key} label="合言葉をコピー" />
          </div>
        )}
        <p className="meal-key__url">
          送り先の URL: <code>{url}</code> <CopyButton text={url} label="URL をコピー" />
        </p>
        <details className="meal-key__steps">
          <summary>手順</summary>
          {steps}
        </details>
      </div>
    );
  };

  return (
    <>
      <h3 className="settings-group">ほかのアプリから使う(自分の分)</h3>
      <p className="note">
        iPhone のショートカットと Claude は、SABU6 のログイン画面を通れないため、人ごとの合言葉で使います。合言葉は、体重と写真登録で別々です。
        初めて使う前に、Cloudflare で「api/open/*」をログインの対象から外す設定が1回だけ要ります(手順はリポジトリの docs/cloudflare-setup.md)。
      </p>
      {keys === null && !error && <p className="note">読み込み中…</p>}
      {block(
        "weight",
        "体重と歩数を iPhone のショートカットで送る",
        `${base}/weights`,
        <ol className="meal-key__list">
          <li>上の「合言葉を作る」を押します。</li>
          <li>
            ショートカットのアプリで新しいショートカットを作り、次の順に並べます(この順番が大事です)。
            <ol>
              <li>「ヘルスケアサンプルを検索」: 種類は「体重」、開始日は「過去 7 日」、単位は「kg」(初回だけ、期間を長くして過去の分も送れます。1回 1,000 件まで)。</li>
              <li>「各項目を繰り返す」(対象は「ヘルスケアサンプル」)。</li>
              <li>
                繰り返しの中に「テキスト」: 「繰り返し項目」を入れてタップし「開始日」を選び、日付フォーマットを「ISO 8601」・時刻を含めるをオンにします。
                空白を1つ入れ、もう一度「繰り返し項目」を入れて、今度は「値」を選びます。
              </li>
              <li>「繰り返しの終了」の下に「テキストを結合」(対象は「繰り返しの結果」、区切りは「改行」)。</li>
              <li>
                その下に「URL の内容を取得」: URL の欄(自動で入る変数は消す)に上の送り先を貼り、方法は「POST」。
                ヘッダは1行だけで、左の欄に「Authorization」、右の欄に「Bearer 合言葉」(Bearer と合言葉の間に空白1つ)。
                本文を要求は「JSON」で、フィールドは1行だけ(種類はテキスト)、左の欄に「text」、右の欄に変数の「結合済みのテキスト」。
                左右の欄に「キー」「値」という文字は入れません(薄い字はただの見本です)。空の行が残っていたら消します。
              </li>
              <li>(任意)「結果を表示」で、「○件を受け取りました」と出れば成功です。「ネットワーク接続が切れました」と出るときは、ヘッダに日本語や空の行がないか確かめます。</li>
            </ol>
          </li>
          <li>
            歩数も送るときは、同じショートカットの下に続けて次を足します(上の体重の4つを長押し→「複製」して、直すと早いです)。
            <ol>
              <li>
                「ヘルスケアサンプルを検索」: 種類は「歩数」、開始日は「過去 7 日」、「グループ化」は「日」(1日ごとの合計にする。iPhone と Apple
                Watch の重なりは、ヘルスケアが除いた値になります)。
              </li>
              <li>「各項目を繰り返す」・繰り返しの中の「テキスト」(開始日 と 値)・「テキストを結合」は、体重と同じです。</li>
              <li>
                「URL の内容を取得」: URL は <code>{base}/activity?type=steps</code>。方法・ヘッダ・本文は体重と同じです(合言葉も同じ)。
              </li>
              <li>
                (任意)歩いた距離も送るときは、種類「歩行+ランニングの距離」・単位「km」で同じ形にして、URL の最後を <code>type=distance</code>
                にします。アクティブエネルギー(Apple Watch など)は、種類「アクティブエネルギー」・単位「kcal」で <code>type=active</code> です。
              </li>
            </ol>
          </li>
          <li>
            オートメーションで、毎朝の決まった時刻に、このショートカットを「すぐに実行」にします。同じ日の値を何度送っても増えません。
            歩数は、夜(例: 22時)にも実行すると、その日の歩数がほぼ1日分になります(同じ日の歩数は、新しい合計で上書きします)。
          </li>
        </ol>,
      )}
      {block(
        "mcp",
        "栄養成分表示の写真を Claude で登録する",
        `${base}/mcp`,
        <ol className="meal-key__list">
          <li>上の「合言葉を作る」を押します。</li>
          <li>Claude の「カスタマイズ」→「コネクタ」→「+ 追加」→「カスタムコネクタを追加」を開き、上の URL を入れます。</li>
          <li>
            認証は「サインインなし」を選びます(「今すぐサインイン(検出済み)」は選ばない。SABU6 は OAuth のサインイン画面を持たないため)。
            「リクエストヘッダー」の「+ ヘッダーを追加」で、名前に「Authorization」、値に「Bearer 合言葉」(Bearer と合言葉の間に空白1つ)を入れて追加します。
            画面に「API key」を選ぶ欄がある版なら、それを選んで合言葉を貼り、送り方を「Authorization: Bearer」にしても同じです。
          </li>
          <li>チャットの左下の「+」→「コネクタ」で、このコネクタをオンにします。</li>
          <li>栄養成分表示の写真を貼って「SABU6 に登録して」と頼みます。Claude が読んだ値を見せるので、確かめて OK と答えると登録されます。</li>
          <li>登録した食品は、食品を追加するときの検索とマイメニューに出ます(マイメニューで直せます)。</li>
        </ol>,
      )}
      {error && <p className="message message--error">{error}</p>}
    </>
  );
}
