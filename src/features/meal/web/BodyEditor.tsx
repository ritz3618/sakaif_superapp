/**
 * 基礎代謝の計算に使う体のデータ(人ごと。第二段階、引き継ぎメモ 13-6)。目標の画面の下に置く。
 * 標準はミフリン・セントジョー式(性別・生年月日・身長・体重)。カッチ・マッカードル式は、
 * ジムの測定器などで正確に測った体脂肪率を、体重の画面で手入力したときに使う(家庭用の体重計の値は精度が低いため、標準にしない)。
 * 身体活動レベル(食事摂取基準の区分)は、1日の画面の標準的な維持カロリー(基礎代謝 × 身体活動レベル。参考)に使う。
 */
import { useState } from "react";
import type { FeatureScreenProps } from "../../../core/web/feature-api";
import { ACTIVITY_LEVELS, activityFactor, type ActivityLevel } from "../shared/activity";
import type { BmrFormula, BodyProfile, Sex } from "../shared/types";
import { errorText } from "./format";

export function BodyEditor({ apiFetch, personId, initial }: Pick<FeatureScreenProps, "apiFetch"> & { personId: number; initial: BodyProfile }) {
  const [sex, setSex] = useState<Sex | "">(initial.sex ?? "");
  const [birthDate, setBirthDate] = useState(initial.birthDate ?? "");
  const [height, setHeight] = useState(initial.heightCm === null ? "" : String(initial.heightCm));
  const [formula, setFormula] = useState<BmrFormula>(initial.bmrFormula);
  const [level, setLevel] = useState<ActivityLevel>(initial.activityLevel);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    try {
      await apiFetch(`/people/${personId}`, {
        method: "PATCH",
        body: JSON.stringify({ sex: sex || null, birthDate: birthDate || null, heightCm: height === "" ? null : height, bmrFormula: formula, activityLevel: level }),
      });
      setMessage({ text: "保存しました。", error: false });
    } catch (e) {
      setMessage({ text: errorText(e), error: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel meal-form">
      <h2 className="meal-label">基礎代謝の計算に使う体のデータ(任意)</h2>
      <p className="note">1日の画面の「消費カロリーの目安」と、体重とグラフの画面で、基礎代謝と維持カロリーを出すのに使います。</p>
      <div className="meal-field-row">
        <label className="meal-field">
          <span>性別</span>
          <select value={sex} onChange={(e) => setSex(e.target.value as Sex | "")}>
            <option value="">未設定</option>
            <option value="female">女性</option>
            <option value="male">男性</option>
          </select>
        </label>
        <label className="meal-field">
          <span>身長</span>
          <span className="meal-field__unit">
            <input type="number" inputMode="decimal" value={height} onChange={(e) => setHeight(e.target.value)} />
            cm
          </span>
        </label>
      </div>
      <label className="meal-field">
        <span>生年月日</span>
        <input type="date" value={birthDate} onChange={(e) => setBirthDate(e.target.value)} />
      </label>
      <fieldset className="meal-field meal-formula">
        <legend>基礎代謝の式</legend>
        <label>
          <input type="radio" name="bmr-formula" checked={formula === "mifflin"} onChange={() => setFormula("mifflin")} />
          <span>ミフリン・セントジョー式(標準。性別・年齢・身長・体重から)</span>
        </label>
        <label>
          <input type="radio" name="bmr-formula" checked={formula === "katch"} onChange={() => setFormula("katch")} />
          <span>カッチ・マッカードル式(体脂肪率から。ジムなどで正確に測った値を、体重の画面で手入力したときに)</span>
        </label>
      </fieldset>
      <fieldset className="meal-field meal-formula">
        <legend>身体活動レベル(標準的な維持カロリー = 基礎代謝 × この値)</legend>
        {ACTIVITY_LEVELS.map((l) => (
          <label key={l.id}>
            <input type="radio" name="activity-level" checked={level === l.id} onChange={() => setLevel(l.id)} />
            <span>
              {l.label}({activityFactor(l.id, null)?.toFixed(2)}): {l.note}
            </span>
          </label>
        ))}
        <small className="note">値は「日本人の食事摂取基準(2025年版)」の18〜64歳の値です。65歳以上は少し低い値を使います。</small>
      </fieldset>
      {message && <p className={message.error ? "message message--error" : "message"}>{message.text}</p>}
      <div className="buttons">
        <button type="button" className="button--secondary" disabled={busy} onClick={() => void save()}>
          体のデータを保存
        </button>
      </div>
    </section>
  );
}
