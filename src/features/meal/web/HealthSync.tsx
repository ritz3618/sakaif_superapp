/**
 * 設定: ヘルスケアとの食事のデータのやりとり(自分の分。2026-12-10。考え方は shared/health.ts)。
 * 取り込み(ヘルスケア → SABU6)と書き込み(SABU6 → ヘルスケア)のショートカットの手順・書き始める日・取り込んだ分を消す。
 * 合言葉は、体重と歩数のショートカットと同じ。
 */
import { useCallback, useEffect, useState } from "react";
import type { FeatureScreenProps } from "../../../core/web/feature-api";
import { EXPORT_DELAY_DAYS, EXPORT_SHORTCUT_NAME } from "../shared/health";
import type { HealthStatus } from "../shared/types";
import { errorText } from "./format";

const when = (iso: string) =>
  new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso));

export function HealthSync({ apiFetch, featureId }: Pick<FeatureScreenProps, "apiFetch"> & { featureId: string }) {
  const [status, setStatus] = useState<HealthStatus | null>(null);
  const [from, setFrom] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const base = `${window.location.origin}/api/open/${featureId}`;

  const call = useCallback(
    async (path: string, init?: RequestInit) => {
      setBusy(true);
      try {
        const response = await apiFetch(path, init);
        const next = (await response.json()) as HealthStatus;
        setStatus(next);
        setFrom(next.export.from ?? "");
        setError(null);
      } catch (e) {
        setError(errorText(e));
      } finally {
        setBusy(false);
      }
    },
    [apiFetch],
  );

  useEffect(() => {
    void call("/health");
  }, [call]);

  const saveFrom = (value: string | null) => void call("/health/export-from", { method: "PUT", body: JSON.stringify({ from: value }) });
  const removeIntake = () => {
    if (!window.confirm("ヘルスケアから取り込んだ合計を、全部消しますか?(SABU6 で記録した分は消えません)")) return;
    void call("/health/intake", { method: "DELETE" });
  };

  return (
    <>
      <h3 className="settings-group">ヘルスケアの食事のデータ(自分の分)</h3>
      <p className="note">
        Web アプリはヘルスケアを直接読み書きできないので、iPhone のショートカットを使います。合言葉は、上の「体重と歩数」と同じです。
      </p>
      {status === null && !error && <p className="note">読み込み中…</p>}

      <div className="meal-key">
        <h4 className="meal-key__title">ヘルスケアから取り込む(カロミルなどが書いた分)</h4>
        <p className="note">
          摂取カロリーと PFC の1日の合計を取り込みます。SABU6 で記録した日は SABU6 の記録を使い、記録の無い日だけ、取り込んだ合計をまとめ・グラフ・推定に使います。
        </p>
        {status && (
          <div className="meal-health-settings__row">
            <span className="note">
              {status.intake.days > 0 ? `取り込んだ分: ${status.intake.days}日(${status.intake.from}〜${status.intake.to})` : "取り込んだ分: まだありません"}
            </span>
            {status.intake.days > 0 && (
              <button type="button" className="button--secondary button--small meal-danger" disabled={busy} onClick={removeIntake}>
                取り込んだ分を消す
              </button>
            )}
          </div>
        )}
        <p className="meal-key__url">
          送り先の URL: <code>{base}/intake?type=kcal</code>
        </p>
        <details className="meal-key__steps">
          <summary>手順</summary>
          <ol className="meal-key__list">
            <li>
              ショートカットのアプリで新しいショートカットを作り、次の順に並べます(体重のショートカットと同じ形です)。
              <ol>
                <li>
                  「ヘルスケアサンプルを検索」: 種類は、食事の「エネルギー」(摂取したカロリー。種類の一覧の検索で「エネルギー」と入れ、アクティブエネルギー・安静時消費エネルギーではない方)。
                  「フィルタを追加」で「ソース」が「カロミル」(SABU6 から書いた分を、また取り込まないため)。開始日は「過去 1 年」、「グループ化」は「日」、単位は「kcal」。
                </li>
                <li>「各項目を繰り返す」・繰り返しの中の「テキスト」(開始日を ISO 8601・時刻を含める、空白、値)・「テキストを結合」(改行)は、体重と同じです。</li>
                <li>
                  「URL の内容を取得」: URL は <code>{base}/intake?type=kcal</code>。方法は「POST」、ヘッダと本文(JSON の text)は体重と同じです。
                </li>
                <li>
                  同じ4つを複製して、タンパク質(単位「g」、URL の最後を <code>type=protein</code>)・脂質(<code>type=fat</code>)・炭水化物(<code>type=carbs</code>)も足します。
                </li>
              </ol>
            </li>
            <li>1回動かせば足ります。同じ日を何度送っても、新しい合計で上書きします(増えません)。1回に送れるのは400日分までです。</li>
          </ol>
        </details>
      </div>

      <div className="meal-key">
        <h4 className="meal-key__title">ヘルスケアに書く(SABU6 で記録した分)</h4>
        <p className="note">
          ショートカットからヘルスケアには、足すことしかできません(前に書いた値を消せない)。そこで、その日が終わって{EXPORT_DELAY_DAYS}日後の朝に、1日の合計を1回だけ書きます(前の日を直す時間をとるため)。
          すぐ書きたい日は、1日の画面の「今すぐヘルスケアに書く」で書けます。書いた日は覚えるので、二度は書きません。
        </p>
        <label className="meal-field">
          <span>ヘルスケアに書き始める日(この日より前は書きません。空なら書きません)</span>
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <div className="buttons">
          <button type="button" className="button--small" disabled={busy || from === (status?.export.from ?? "")} onClick={() => saveFrom(from || null)}>
            保存
          </button>
          {status?.export.from && (
            <button type="button" className="button--secondary button--small" disabled={busy} onClick={() => saveFrom(null)}>
              書くのをやめる
            </button>
          )}
        </div>
        <p className="note">
          カロミルなどからヘルスケアへの書き込みを止めた日の、次の日にしてください(同じ日を両方が書くと、ヘルスケアの中で二重になります)。
        </p>
        {status && (
          <p className="note">
            {status.export.days > 0 ? `書いた日: ${status.export.days}日(最後に書いた日時 ${when(status.export.lastSentAt!)})` : "書いた日: まだありません"}
          </p>
        )}
        <p className="meal-key__url">
          送り先の URL: <code>{base}/health-export</code>
        </p>
        <details className="meal-key__steps">
          <summary>手順</summary>
          <ol className="meal-key__list">
            <li>
              ショートカットのアプリで新しいショートカットを作り、名前を「{EXPORT_SHORTCUT_NAME}」にします(1日の画面のボタンが、この名前で動かします。1文字でも違うと動きません)。
              ショートカットの設定(ⓘ)で、入力に「テキスト」を受け取るようにし、入力が無いときは「続行」にします。
            </li>
            <li>
              「URL の内容を取得」: URL は <code>{base}/health-export?date=</code> のあとに変数の「ショートカットの入力」を入れます(毎朝の自動実行では空になり、まだ書いていない日をまとめて返します)。
              方法は「GET」、ヘッダは体重と同じ(Authorization)。本文はありません。
            </li>
            <li>「辞書の値を取得」(キーは days)→「各項目を繰り返す」。</li>
            <li>
              繰り返しの中: 「辞書の値を取得」(キーは at)→「入力から日付を取得」。続けて「ヘルスケアサンプルを記録」を4つ:
              食事の「エネルギー」(値は、繰り返し項目の kcal、日付は上の日付)・タンパク質(protein)・脂質(fat)・炭水化物(carbs)。
            </li>
            <li>
              「繰り返しの終了」の下に「URL の内容を取得」: URL は <code>{base}/health-export</code>、方法は「POST」、ヘッダは同じ、本文は JSON で text の欄に、
              最初の「URL の内容を取得」の結果から「辞書の値を取得」(キーは ack)を入れます(書いた日を SABU6 が覚えます)。
            </li>
            <li>(任意)最初の結果の message を「結果を表示」で出すと、何日分を書いたかがわかります。</li>
            <li>オートメーションで、毎朝の決まった時刻に、このショートカットを「すぐに実行」にします。</li>
          </ol>
          <p className="note">ショートカットの動作の名前は、iOS の版によって少し違うことがあります。この手順は実機でまだ試していないので、動かないところがあれば教えてください。</p>
        </details>
      </div>
      {error && <p className="message message--error">{error}</p>}
    </>
  );
}
