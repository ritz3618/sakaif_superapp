/**
 * 設定: 食事のデータの取り込みと、ヘルスケアとのやりとり(自分の分。2026-12-10。考え方は shared/health.ts・shared/sheet-import.ts)。
 * 取り込み(スプレッドシートの貼り付け。ヘルスケアのショートカットからの取り込みは保留)と、
 * 書き込み(SABU6 → ヘルスケア)のショートカットの手順・書き始める日・取り込んだ分を消す。
 * 合言葉は、体重と歩数のショートカットと同じ。
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import type { FeatureScreenProps } from "../../../core/web/feature-api";
import { EXPORT_DELAY_DAYS, EXPORT_SHORTCUT_NAME } from "../shared/health";
import { parseSheet, sheetSummary } from "../shared/sheet-import";
import type { HealthStatus } from "../shared/types";
import { errorText } from "./format";

const when = (iso: string) =>
  new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso));

export function HealthSync({ apiFetch, featureId }: Pick<FeatureScreenProps, "apiFetch"> & { featureId: string }) {
  const [status, setStatus] = useState<HealthStatus | null>(null);
  const [from, setFrom] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const parsed = useMemo(() => (sheet.trim() === "" ? null : parseSheet(sheet)), [sheet]);
  const base = `${window.location.origin}/api/open/${featureId}`;

  const call = useCallback(
    async (path: string, init?: RequestInit) => {
      setBusy(true);
      try {
        const response = await apiFetch(path, init);
        const next = (await response.json()) as HealthStatus & { message?: string };
        setStatus(next);
        setNotice(next.message ?? null);
        setFrom(next.export.from ?? "");
        setError(null);
        return true;
      } catch (e) {
        setError(errorText(e));
        return false;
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
  const importSheet = async () => {
    if (await call("/health/sheet", { method: "POST", body: JSON.stringify({ text: sheet }) })) setSheet("");
  };
  const removeIntake = () => {
    if (!window.confirm("取り込んだ1日の合計と、スプレッドシートから取り込んだ目標を、全部消しますか?(SABU6 で記録した分・決めた目標と「筋トレした」の印は消えません)")) return;
    void call("/health/intake", { method: "DELETE" });
  };

  return (
    <>
      <h3 className="settings-group">食事のデータの取り込みとヘルスケア(自分の分)</h3>
      <p className="note">
        Web アプリはヘルスケアを直接読み書きできないので、ヘルスケアとのやりとりには iPhone のショートカットを使います。合言葉は、上の「体重と歩数」と同じです。
      </p>
      {status === null && !error && <p className="note">読み込み中…</p>}

      <div className="meal-key">
        <h4 className="meal-key__title">取り込んだ1日の合計(カロミルなどで記録してきた分)</h4>
        <p className="note">
          摂取カロリーと PFC の1日の合計です。SABU6 で記録した日は SABU6 の記録を使い、記録の無い日だけ、取り込んだ合計をまとめ・グラフ・推定に使います。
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

        <h5 className="meal-health-settings__sub">スプレッドシートから取り込む</h5>
        <p className="note">
          スプレッドシートを、見出しの行ごと全部選んでコピーし、下に貼り付けます。使う列は「日付」「タンパク質記録」「脂質記録」「炭水化物記録」「…記録(kcal)」「筋トレ有無」と、目標の4つの列です。
          目標は、変わった日からの目標として入れます(SABU6 で決めた目標の最初の日より前だけ)。同じ日をもう一度取り込むと、新しい値で上書きします。筋トレの印がある日は「筋トレした」にします(印の無い日の「筋トレした」は消しません)。
        </p>
        <textarea
          className="meal-health-settings__paste"
          rows={4}
          value={sheet}
          placeholder="ここに貼り付け"
          onChange={(e) => setSheet(e.target.value)}
        />
        {parsed && "error" in parsed && <p className="message message--error">{parsed.error}</p>}
        {parsed && !("error" in parsed) && (
          <>
            <p className="note">{sheetSummary(parsed)}</p>
            {parsed.problems.length > 0 && (
              <ul className="note">
                {parsed.problems.map((p) => (
                  <li key={p}>{p}(この行は飛ばします)</li>
                ))}
              </ul>
            )}
          </>
        )}
        <div className="buttons">
          <button type="button" className="button--small" disabled={busy || !parsed || "error" in parsed} onClick={importSheet}>
            取り込む
          </button>
        </div>
        {notice && <p className="message">{notice}</p>}

        <details className="meal-key__steps">
          <summary>ヘルスケアから取り込む(ショートカット。いまは保留)</summary>
          <p className="note">ヘルスケアに書かれた食事のデータ(カロミルなどが書いた分)を、iPhone のショートカットで送る方法です。</p>
        <p className="meal-key__url">
            送り先の URL: <code>{base}/intake?type=kcal</code>
          </p>
          <details className="meal-key__steps">
            <summary>ショートカットの手順</summary>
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
            <li>「辞書の値を取得」(キーは days。入力は上の「URL の内容」)→「各項目を繰り返す」(入力はその「辞書の値」)。</li>
            <li>
              繰り返しの中は、次の順に置きます。値を取り出したすぐ下で使うと、どの「辞書の値」かを取り違えません。
              <ol>
                <li>「辞書の値を取得」(キーは at)→「入力から日付を取得」(入力は、そのすぐ上の at の「辞書の値」)</li>
                <li>「辞書の値を取得」(キーは kcal)→「ヘルスケアサンプルを記録」(種類は「摂取エネルギー」、値はすぐ上の「辞書の値」、単位は kcal、日付は上の「日付」)</li>
                <li>同じように protein →「タンパク質」(g)、fat →「総脂肪」(g)、carbs →「炭水化物」(g)</li>
              </ol>
              <strong>間違えやすいところ</strong>: 「辞書の値を取得」を置くと、入力が自動で「すぐ上のアクションの結果」になります。繰り返しの中の5つは、入力をすべて「繰り返し項目」に選び直してください。
              また、「辞書の値」はどれも同じ名前なので、記録の値や日付の欄は、タップして「変数を選択」から、使いたいアクションを指で選んでください
              (違うものを選ぶと、別の日付に書いたり、カロリーに炭水化物の量が入ったりします)。
            </li>
            <li>
              「繰り返しの終了」の下に「URL の内容を取得」: URL は <code>{base}/health-export</code>、方法は「POST」、ヘッダは同じ、本文は JSON で text の欄に、
              最初の「URL の内容を取得」の結果から「辞書の値を取得」(キーは ack)を入れます(書いた日を SABU6 が覚えます)。
              正しく書けなかった日は、ヘルスケアのアプリでその値を消してから、1日の画面の「書いた覚えを取り消す」で、もう一度書けます。
            </li>
            <li>(任意)最初の結果の message を「結果を表示」で出すと、何日分を書いたかがわかります。</li>
            <li>まずは1日の画面の「今すぐヘルスケアに書く」で1日分だけ試し、ヘルスケアのアプリで日付(その日の 12:00)と値を確かめます。</li>
            <li>オートメーションで、毎朝の決まった時刻に、このショートカットを「すぐに実行」にします。</li>
          </ol>
          <p className="note">ショートカットの動作の名前は、iOS の版によって少し違うことがあります。この手順は、実機で最後まで動くところをまだ確かめていないので、動かないところがあれば教えてください。</p>
        </details>
      </div>
      {error && <p className="message message--error">{error}</p>}
    </>
  );
}
