/**
 * 設定の「ウィジェット」画面(iPhone のウィジェット。引き継ぎメモ 12 節)。
 * 合言葉(人ごと)、Scriptable に貼る数行、導入の手順、押したときの開き方を、この1画面にまとめる。
 * 合言葉は作った直後に1回だけ表示する(サーバーにはハッシュだけを保存するので、あとからは表示できない)。
 */
import { useEffect, useState } from "react";
import {
  buildOpenUrl,
  OPEN_MODE_LABEL,
  openTemplate,
  widgetLoaderCode,
  type WidgetOpenMode,
  type WidgetOptions,
  type WidgetSettingsResponse,
} from "../../shared/widget";
import { apiJson } from "../api";
import { Header } from "../Header";
import { errorMessage, formatJst } from "./common";

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function CopyBox({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState<string | null>(null);
  return (
    <div className="widget-copy">
      <pre className="widget-copy__text">{text}</pre>
      <div className="buttons">
        <button type="button" onClick={async () => setDone((await copyText(text)) ? "コピーしました" : "コピーできませんでした。長押しで選んでコピーしてください")}>
          {label}
        </button>
      </div>
      {done && <p className="message">{done}</p>}
    </div>
  );
}

export function WidgetPage() {
  const [state, setState] = useState<WidgetSettingsResponse | null>(null);
  const [newKey, setNewKey] = useState<string | null>(null);
  const [options, setOptions] = useState<WidgetOptions | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [optionsMessage, setOptionsMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = () =>
    apiJson<WidgetSettingsResponse>("/api/core/widget")
      .then((r) => {
        setState(r);
        setOptions(r.options);
      })
      .catch((e: unknown) => setMessage(errorMessage(e)));

  useEffect(() => {
    void load();
  }, []);

  const createKey = async () => {
    if (state?.key && !window.confirm("合言葉を作り直すと、今の合言葉は使えなくなります。iPhone で入れ直す必要があります。作り直しますか?")) return;
    setBusy(true);
    try {
      const r = await apiJson<{ key: string }>("/api/core/widget/key", { method: "POST" });
      setNewKey(r.key);
      setMessage(null);
      await load();
    } catch (error) {
      setMessage(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const deleteKey = async () => {
    if (!window.confirm("合言葉を無効にすると、ウィジェットに値が出なくなります。無効にしますか?")) return;
    setBusy(true);
    try {
      await apiJson("/api/core/widget/key", { method: "DELETE" });
      setNewKey(null);
      setMessage("無効にしました。");
      await load();
    } catch (error) {
      setMessage(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  /** 開き方などを保存する(選択肢は選んだらすぐ、名前などの文字は「保存」で) */
  const saveOptions = async (next: WidgetOptions) => {
    setOptions(next);
    setBusy(true);
    try {
      const r = await apiJson<{ options: WidgetOptions }>("/api/core/widget/options", { method: "PUT", body: JSON.stringify(next) });
      setOptions(r.options);
      setState((prev) => (prev ? { ...prev, options: r.options } : prev));
      setOptionsMessage(
        "保存しました。ウィジェットに反映されるのは、次の更新(最大1時間ほど)からです。すぐ試すときは、Scriptable で SABU6 のスクリプトを実行して「押したときの動きを試す」を押してください。",
      );
    } catch (error) {
      setOptionsMessage(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const host = window.location.host;
  const saved = state?.options ?? null;
  const sample = saved ? buildOpenUrl(openTemplate(saved), host, "/", saved.shortcutName) : "";
  const textChanged = !!saved && !!options && (saved.shortcutName !== options.shortcutName || saved.customTemplate !== options.customTemplate);

  return (
    <div className="page">
      <Header title="ウィジェット" showHome />
      <main className="settings">
        <p className="note">
          iPhone のホーム画面とロック画面に、SABU6 のウィジェットを置けます。無料のアプリ「Scriptable」を使います。
          合言葉と押したときの開き方は、人ごとの設定です(夫婦それぞれの iPhone で設定します)。
        </p>
        {message && <p className="message message--error">{message}</p>}

        <section className="panel">
          <h2>1. 合言葉</h2>
          <p className="note">
            ウィジェットは SABU6 のログイン画面を通れないため、ウィジェット専用の合言葉で守ります。
            合言葉は SABU6 が作ります。作った直後にだけ表示されるので、iPhone の Scriptable に貼り付けるまで、この画面を開いたままにしてください。
          </p>
          <dl className="kv">
            <div className="kv-row">
              <dt>状態</dt>
              <dd>{state ? (state.key ? `設定済み(${formatJst(state.key.createdAt)} に作成)` : "まだありません") : "読み込み中"}</dd>
            </div>
            {state?.key && (
              <div className="kv-row">
                <dt>ウィジェットが最後に使った日時</dt>
                <dd>{formatJst(state.key.lastUsedAt, "まだ使われていません")}</dd>
              </div>
            )}
          </dl>
          {newKey && (
            <>
              <p className="note note--warn">新しい合言葉です。この画面を離れると、もう表示できません。</p>
              <CopyBox text={newKey} label="合言葉をコピー" />
            </>
          )}
          <div className="buttons">
            <button type="button" disabled={busy || !state} onClick={createKey}>
              {state?.key ? "合言葉を作り直す" : "合言葉を作る"}
            </button>
            {state?.key && (
              <button type="button" className="button--secondary" disabled={busy} onClick={deleteKey}>
                無効にする
              </button>
            )}
          </div>
        </section>

        <section className="panel">
          <h2>2. Scriptable に貼る数行</h2>
          <p className="note">
            ウィジェットの本体は SABU6 のサーバーにあり、この数行が毎回最新の本体を取ってきます。本体が直ると、iPhone では何もしなくても次の更新で反映されます。
            合言葉は含まれていません。
          </p>
          <CopyBox text={widgetLoaderCode(window.location.origin)} label="数行をコピー" />
        </section>

        <section className="panel">
          <h2>3. 導入の手順</h2>
          <ol className="widget-steps">
            <li>
              App Store で <strong>Scriptable</strong>(無料)を入れます。
            </li>
            <li>
              Scriptable を開き、右上の <strong>＋</strong> で新しいスクリプトを作ります。上に出る名前を押して <strong>SABU6</strong> に変えます。
            </li>
            <li>
              「2. Scriptable に貼る数行」の <strong>数行をコピー</strong> で写したものを貼り付け、右下の <strong>▶︎</strong>(実行)を押します。
            </li>
            <li>
              合言葉を聞かれたら(初回だけ)、「1. 合言葉」の <strong>合言葉をコピー</strong> で写したものを貼り付けて <strong>保存</strong> を押します。合言葉は iPhone のキーチェーンに保存されます。
            </li>
            <li>見たい大きさの一覧が出たら、ロック画面・小・中を選んで見え方を確かめます。右上の「完了」で閉じます。</li>
            <li>
              <strong>ホーム画面に置く</strong>: ホーム画面の何もないところを長押し → 左上の <strong>編集</strong> → <strong>ウィジェットを追加</strong> →
              <strong>Scriptable</strong> → 小か中を選んで追加します。置いたウィジェットを長押し → <strong>ウィジェットを編集</strong> → <strong>Script</strong> で
              <strong>SABU6</strong> を選びます。
            </li>
            <li>
              <strong>ロック画面に置く</strong>: ロック画面を長押し → <strong>カスタマイズ</strong> → <strong>ロック画面</strong> → 時計の下の枠を押し、
              <strong>Scriptable</strong> の長方形を選びます。置いた枠をもう一度押して、<strong>Script</strong> で <strong>SABU6</strong> を選びます。
            </li>
            <li>
              <strong>グラフを置く</strong>: 同じように Scriptable のウィジェットを置き、<strong>Script</strong> を SABU6 にして、<strong>Parameter</strong> に
              グラフの名前(下の「ウィジェットに出るもの」)を書きます。ホーム画面の中サイズがおすすめです。ロック画面の長方形にも置けます。
            </li>
            <li>
              <strong>押したときに開く画面</strong>: 下の「4. 押したときの開き方」で選びます。Scriptable 側の「When Interacting」は Open App のままにします(このウィジェットが決めた行き先が優先されます)。
            </li>
          </ol>
          <p className="note">iOS のバージョンによって、ボタンの名前が少し違うことがあります。</p>
        </section>

        <section className="panel">
          <h2>4. 押したときの開き方</h2>
          <p className="note">
            ウィジェットを押すと、iPhone はまず Scriptable を開き、Scriptable がここで選んだ方法で SABU6 を開きます。選ぶとすぐに保存されます(iPhone で貼り直す必要はありません)。
          </p>
          {saved && options && (
            <>
              <dl className="kv">
                <div className="kv-row">
                  <dt>今の設定</dt>
                  <dd>
                    {OPEN_MODE_LABEL[saved.open]}
                    {saved.open === "shortcut" ? `(「${saved.shortcutName}」)` : ""}
                  </dd>
                </div>
              </dl>
              <div className="setting">
                <div className="setting__head">
                  <span className="setting__label">開き方</span>
                </div>
                <div className="setting__inputs">
                  <select
                    value={options.open}
                    disabled={busy}
                    onChange={(e) => void saveOptions({ ...options, open: e.target.value as WidgetOpenMode })}
                    aria-label="開き方"
                  >
                    {(Object.keys(OPEN_MODE_LABEL) as WidgetOpenMode[]).map((mode) => (
                      <option key={mode} value={mode}>
                        {OPEN_MODE_LABEL[mode]}
                      </option>
                    ))}
                  </select>
                </div>
                {options.open === "webapp" && (
                  <p className="note">
                    ホーム画面に追加した SABU6 を、Scriptable から直接開く方法です。Apple の公式の方法ではありません。Scriptable が開いたまま止まるときは、「ショートカット経由」にしてください。
                  </p>
                )}
                {options.open === "shortcut" && (
                  <>
                    <p className="note">
                      Scriptable → ショートカット → SABU6 の順に一瞬ずつ切り替わって開きます。ショートカットのアプリに、次のショートカットを1つ作っておきます。
                    </p>
                    <ol className="widget-steps">
                      <li>ショートカットのアプリで、右上の <strong>＋</strong> を押します。</li>
                      <li>
                        アクションの検索で <strong>URLを開く</strong> を選び、URL に <code>webapp://{host}</code> と入力して、すぐ後ろに変数の
                        <strong>ショートカットの入力</strong> を付けます。
                      </li>
                      <li>
                        ショートカットの名前を、下の「ショートカットの名前」と同じ <strong>{saved.shortcutName}</strong> にします。
                      </li>
                    </ol>
                    <div className="setting__head">
                      <span className="setting__label">ショートカットの名前</span>
                    </div>
                    <div className="setting__inputs">
                      <input
                        type="text"
                        value={options.shortcutName}
                        disabled={busy}
                        onChange={(e) => setOptions({ ...options, shortcutName: e.target.value })}
                        aria-label="ショートカットの名前"
                      />
                      <button type="button" disabled={busy || !textChanged} onClick={() => void saveOptions(options)}>
                        保存
                      </button>
                    </div>
                  </>
                )}
                {options.open === "safari" && <p className="note">Safari で開きます。Safari でも一度 SABU6 のログインが必要です。</p>}
                {options.open === "custom" && (
                  <>
                    <p className="note">
                      URL の形を自分で書きます。<code>{"{host}"}</code> がホスト名、<code>{"{path}"}</code> が開く画面、<code>{"{name}"}</code> がショートカットの名前になります。
                    </p>
                    <div className="setting__inputs">
                      <input
                        type="text"
                        value={options.customTemplate}
                        disabled={busy}
                        onChange={(e) => setOptions({ ...options, customTemplate: e.target.value })}
                        aria-label="URL の形"
                      />
                      <button type="button" disabled={busy || !textChanged} onClick={() => void saveOptions(options)}>
                        保存
                      </button>
                    </div>
                  </>
                )}
                <p className="note widget-url">ホームを開くときの URL(今の設定): {sample}</p>
              </div>
              {optionsMessage && <p className="message">{optionsMessage}</p>}
            </>
          )}
        </section>

        <section className="panel">
          <h2>5. さぶろー</h2>
          {options && (
            <div className="setting">
              <div className="setting__head">
                <span className="setting__label">注意が無いとき、さぶろーを出す</span>
                <label className="switch">
                  <input
                    type="checkbox"
                    checked={options.idleCharacter}
                    disabled={busy}
                    onChange={(e) => void saveOptions({ ...options, idleCharacter: e.target.checked })}
                  />
                  <span className="switch__track" aria-hidden="true" />
                  <span className="visually-hidden">注意が無いとき、さぶろーを出す</span>
                </label>
              </div>
              <p className="note">
                今の時点で注意(⚠️)になっている項目が1つも無いとき(ミルク・おむつの目安を過ぎていない、活動限界に達していない、気圧が今 注意以上でない)に、ホーム画面のウィジェット(小・中・大・特大)全体を、さぶろーの画像にします。
                画像は、ウィジェット用に登録したもの(最大10枚)からランダムに選びます。オフにすると、いつも記録と気圧を出します(自分のウィジェットだけ)。
              </p>
            </div>
          )}
        </section>

        <section className="panel">
          <h2>ウィジェットに出るもの</h2>
          <p className="note">この順に並びます。ロック画面の長方形は ミルク・おむつ・気圧 の3行、ホーム画面の中・大サイズは、経過時間の項目を横に並べ、その下に気圧を出します。小サイズは、いちばん差し迫ったものを大きく出します。</p>
          <ol className="widget-steps">
            {state?.items.map((item) => (
              <li key={`${item.featureName}-${item.label}`}>
                {item.label}({item.featureName})
              </li>
            ))}
          </ol>
          {state && state.charts.length > 0 && (
            <>
              <h3>グラフ(Parameter に書く名前)</h3>
              <ul className="widget-steps">
                {state.charts.map((chart) => (
                  <li key={chart.label}>
                    <strong>{chart.label}</strong>({chart.featureName})
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>

        <section className="panel">
          <h2>困ったとき</h2>
          <ul className="widget-steps">
            <li>「SABU6 に接続できませんでした」: 通信を確かめてください。続くときは、Cloudflare の設定(docs/cloudflare-setup.md の「iPhone のウィジェット」)を Claude に確かめてもらってください。</li>
            <li>「合言葉が違うみたい」: 合言葉を作り直し、Scriptable で SABU6 のスクリプトを開いて「合言葉を入れ直す」を選びます。</li>
            <li>更新の間隔は iOS が決めます(目安は15分〜1時間おき)。経過時間は、更新を待たずに進みます。設定を変えたあとすぐ試すときは、ウィジェットを置き直してください。</li>
            <li>押すと Scriptable が開いたまま止まる: Scriptable で SABU6 のスクリプトを実行し、「押したときの動きを試す」を押してください。SABU6 が開けば設定は正しく、ウィジェットの更新を待つ(または置き直す)だけです。開かなければ、開き方を変えてください。</li>
          </ul>
        </section>
      </main>
    </div>
  );
}
