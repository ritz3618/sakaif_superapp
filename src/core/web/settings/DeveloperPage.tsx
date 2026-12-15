/**
 * 開発者向け設定の画面(/settings/developer/)。設定画面の見出しを続けて10回押すと、設定画面の右上にボタンが出る。
 * - ウィジェットのさぶろーの画像(夫婦共通、最大10枚。ウィジェット専用で、設定の「アイコン」のキャラクターとは別)
 * - core/shared/developer.ts の DEVELOPER_OPTIONS に宣言した項目(本人ごと)
 * - 休憩タイマーの通知・時計のタイマー・音の試作(TimerTestPanel.tsx)
 */
import { useEffect, useState } from "react";
import { DEVELOPER_OPTIONS, type DeveloperOptionDef, type DeveloperState } from "../../shared/developer";
import { WIDGET_IMAGE_MAX, WIDGET_IMAGE_MAX_SIDE, type WidgetImageInfo } from "../../shared/widget";
import { apiJson } from "../api";
import { Header, SETTINGS_BACK } from "../Header";
import { navigate } from "../router";
import { errorMessage } from "./common";
import { AudioTimerTestPanel, ClockTimerTestPanel, TimerTestPanel } from "./TimerTestPanel";

/** 選んだ写真を、長い辺が WIDGET_IMAGE_MAX_SIDE 以下の JPEG にする(base64) */
async function toWidgetJpeg(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, WIDGET_IMAGE_MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("画像を読み込めませんでした");
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.85).replace(/^data:image\/jpeg;base64,/, "");
  } finally {
    URL.revokeObjectURL(url);
  }
}

function WidgetImagesPanel() {
  const [images, setImages] = useState<WidgetImageInfo[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = () =>
    apiJson<WidgetImageInfo[]>("/api/core/widget/images")
      .then(setImages)
      .catch((e: unknown) => setMessage(errorMessage(e)));

  useEffect(() => {
    void load();
  }, []);

  const add = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setBusy(true);
    setMessage(null);
    try {
      for (const file of [...files]) {
        await apiJson("/api/core/widget/images", { method: "POST", body: JSON.stringify({ data: await toWidgetJpeg(file) }) });
      }
      setMessage("足しました。ウィジェットは、次の更新(置き直すとすぐ)から使います。");
    } catch (error) {
      setMessage(errorMessage(error));
    } finally {
      await load();
      setBusy(false);
    }
  };

  const remove = async (id: number) => {
    if (!window.confirm("この画像を消しますか?")) return;
    setBusy(true);
    try {
      await apiJson(`/api/core/widget/images/${id}`, { method: "DELETE" });
      await load();
    } catch (error) {
      setMessage(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const full = (images?.length ?? 0) >= WIDGET_IMAGE_MAX;
  return (
    <section className="panel">
      <h2>ウィジェットのさぶろーの画像</h2>
      <p className="note">
        注意になっている項目が無いときに、ホーム画面のウィジェット全体に出す画像です(夫婦共通、{WIDGET_IMAGE_MAX}枚まで、ランダムに1枚)。
        設定の「アイコン」のキャラクターとは別です。ウィジェットは横長(中・大)と正方形(小)なので、さぶろーが真ん中にいる写真が向いています。
      </p>
      <div className="widget-images">
        {images?.map((image) => (
          <figure key={image.id} className="widget-images__item">
            <img src={`/api/core/widget/images/${image.id}`} alt="" loading="lazy" />
            <button type="button" className="button--secondary button--small" disabled={busy} onClick={() => void remove(image.id)}>
              消す
            </button>
          </figure>
        ))}
      </div>
      {images && images.length === 0 && <p className="note">まだありません。登録するまでは、設定の「アイコン」のキャラクターを小さく出します。</p>}
      <div className="buttons">
        <label className={`file-button${busy || full ? " file-button--disabled" : ""}`}>
          {full ? `${WIDGET_IMAGE_MAX}枚あります` : "写真を足す"}
          <input type="file" accept="image/*" multiple disabled={busy || full} onChange={(e) => void add(e.target.files)} />
        </label>
      </div>
      {message && <p className="message">{message}</p>}
    </section>
  );
}

function OptionField({ def, state, busy, onSave }: {
  def: DeveloperOptionDef;
  state: DeveloperState | null;
  busy: boolean;
  onSave: (value: boolean | string) => void;
}) {
  return (
    <div className="setting">
      <div className="setting__head">
        <span className="setting__label">{def.label}</span>
        {def.type === "boolean" && (
          <label className="switch">
            <input type="checkbox" checked={state?.options[def.key] === true} disabled={busy || !state} onChange={(e) => onSave(e.target.checked)} />
            <span className="switch__track" aria-hidden="true" />
            <span className="visually-hidden">{def.label}</span>
          </label>
        )}
      </div>
      {def.type === "select" && (
        <div className="setting__inputs">
          <select value={String(state?.options[def.key] ?? def.default)} disabled={busy || !state} onChange={(e) => onSave(e.target.value)} aria-label={def.label}>
            {def.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
      )}
      <p className="note">{def.description}</p>
    </div>
  );
}

export function DeveloperPage() {
  const [state, setState] = useState<DeveloperState | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    apiJson<DeveloperState>("/api/core/developer")
      .then(setState)
      .catch((e: unknown) => setMessage(errorMessage(e)));
  }, []);

  const save = async (body: Partial<DeveloperState>, done: string) => {
    setBusy(true);
    try {
      const r = await apiJson<DeveloperState>("/api/core/developer", { method: "PUT", body: JSON.stringify(body) });
      setState(r);
      setMessage(done);
      return r;
    } catch (error) {
      setMessage(errorMessage(error));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const groups = [...new Set(DEVELOPER_OPTIONS.map((d) => d.group))];
  return (
    <div className="page">
      <Header title="開発者向け" back={SETTINGS_BACK} />
      <main className="settings">
        <p className="note">見た目の確認など、ふだんは使わない設定です。</p>
        <TimerTestPanel />
        <ClockTimerTestPanel />
        <AudioTimerTestPanel />
        <WidgetImagesPanel />
        {message && <p className="message">{message}</p>}
        {groups.map((group) => (
          <section className="panel" key={group}>
            <h2>{group}</h2>
            {DEVELOPER_OPTIONS.filter((d) => d.group === group).map((def) => (
              <OptionField
                key={def.key}
                def={def}
                state={state}
                busy={busy}
                onSave={(value) => void save({ options: { [def.key]: value } }, "保存しました。ウィジェットは、次の更新(置き直すとすぐ)から変わります。")}
              />
            ))}
          </section>
        ))}
        <section className="panel">
          <h2>このボタン</h2>
          <p className="note">設定画面の右上の「開発者向け」を隠します。もう一度出すときは、設定画面の見出しの「設定」を続けて10回押します。</p>
          <div className="buttons">
            <button
              type="button"
              className="button--secondary"
              disabled={busy || !state}
              onClick={async () => {
                if (await save({ enabled: false }, "隠しました。")) navigate("/settings/");
              }}
            >
              開発者向けのボタンを隠す
            </button>
          </div>
        </section>
      </main>
    </div>
  );
}
