/**
 * 1日の画面の、その日の目標の切り替え(チートデイ・切れ食い)と、さぶろーのひとこと・週のふりかえり(第二段階)。
 * - チートデイ: 炭水化物の目標を「体重 × 体重1kgあたりの g」(初期値 7g)にする。押したあと、その場で g を直せる。翌日は自動で元に戻る。
 * - 切れ食い: 目標は変えず、超えても警告を出さない。さぶろーも専用のひとこと。
 * - さぶろーは今日の画面だけ。週のふりかえりは月曜の今日の画面(サーバーが返したときだけ)。
 */
import { useEffect, useState } from "react";
import { characterImageUrl } from "../../../core/shared/app";
import type { FeatureScreenProps } from "../../../core/web/feature-api";
import { dayNumber } from "../shared/analysis";
import { mealComment, mealSituation } from "../shared/comments";
import { sumEntries } from "../shared/nutrition";
import { cheatCarbs, DEFAULT_CHEAT_CARBS_PER_KG, WEEKDAY_LABELS, weekdayOf } from "../shared/plan";
import type { DayModeId, DayState } from "../shared/types";
import { errorText, grams, kcal } from "./format";

function DefaultCharacter() {
  return (
    <svg className="meal-character__default" viewBox="0 0 64 64" role="img" aria-label="さぶろー">
      <ellipse cx="32" cy="38" rx="20" ry="16" className="meal-character__body" />
      <path d="M 16 28 L 10 14 L 22 24 Z M 48 28 L 54 14 L 42 24 Z" className="meal-character__horn" />
      <circle cx="25" cy="36" r="2.4" className="meal-character__eye" />
      <circle cx="39" cy="36" r="2.4" className="meal-character__eye" />
      <path d="M 28 44 Q 32 47 36 44" className="meal-character__mouth" />
    </svg>
  );
}

/** 吹き出しの横のキャラクター(設定の「アイコン」で登録した画像。無ければ自前の絵) */
function Character() {
  const [failed, setFailed] = useState(false);
  return (
    <span className="meal-character">
      {failed ? <DefaultCharacter /> : <img src={characterImageUrl()} alt="さぶろー" width={56} height={56} onError={() => setFailed(true)} />}
    </span>
  );
}

/** 今の時刻(日本時間の時)。1分ごとに描き直す */
function useJstHour(): number {
  const read = () => Number(new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Tokyo", hour: "numeric", hourCycle: "h23" }).format(new Date()));
  const [hour, setHour] = useState(read);
  useEffect(() => {
    const id = window.setInterval(() => setHour(read()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  return hour;
}

export function Saburo({ state }: { state: DayState }) {
  const hour = useJstHour();
  if (state.date !== state.today) return null;
  const situation = mealSituation({
    goal: state.goal,
    dayMode: state.dayMode?.mode ?? null,
    entries: state.entries.length,
    intake: sumEntries(state.entries),
    hour,
  });
  return (
    <div className="meal-talk">
      <Character />
      <p className="meal-talk__bubble">{mealComment(situation, hour, dayNumber(state.date))}</p>
    </div>
  );
}

export function WeeklyReviewPanel({ lines, title = "先週のふりかえり" }: { lines: readonly string[]; title?: string }) {
  return (
    <section className="panel meal-review">
      <h2 className="meal-label">{title}</h2>
      <div className="meal-talk meal-talk--review">
        <Character />
        <div className="meal-talk__bubble">
          {lines.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      </div>
    </section>
  );
}

/** 目標の出どころの表示(曜日別・チートデイ・切れ食い) */
export function goalBadge(state: DayState): string | null {
  if (state.dayMode?.mode === "cheat") return "チートデイ";
  if (state.dayMode?.mode === "free") return "切れ食い";
  if (state.goalSource === "weekday") return `${WEEKDAY_LABELS[weekdayOf(state.date)]}曜日の目標`;
  // 維持モードは日ごとに目標が変わるので、そうと分かるように(2026-12-26)
  if (state.base?.mode === "maintain") return "維持モード(その日の消費)";
  if (state.base?.mode === "diet") return "ダイエットモード";
  return null;
}

export function DayModePanel({ apiFetch, state, onChanged }: Pick<FeatureScreenProps, "apiFetch"> & { state: DayState; onChanged(next: DayState): void }) {
  const current = state.dayMode;
  const [perKg, setPerKg] = useState(String(current?.carbsPerKg ?? DEFAULT_CHEAT_CARBS_PER_KG));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!state.base) return null;

  const send = async (mode: DayModeId | null, carbsPerKg?: number) => {
    setBusy(true);
    try {
      const response = await apiFetch("/day-mode", {
        method: "PUT",
        body: JSON.stringify({ personId: state.personId, date: state.date, mode, carbsPerKg }),
      });
      onChanged((await response.json()) as DayState);
      setError(null);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const perKgNumber = Number(perKg);
  const weight = current?.weight ?? state.latestWeight;
  const preview = weight && perKgNumber > 0 ? cheatCarbs(weight, perKgNumber) : null;
  const toggle = (mode: DayModeId) => void send(current?.mode === mode ? null : mode, mode === "cheat" ? perKgNumber || DEFAULT_CHEAT_CARBS_PER_KG : undefined);

  return (
    <section className="panel meal-daymode">
      <div className="meal-daymode__buttons" role="group" aria-label="この日だけの目標">
        {(
          [
            ["cheat", "チートデイ"],
            ["free", "切れ食い"],
          ] as const
        ).map(([mode, label]) => (
          <button
            key={mode}
            type="button"
            className={current?.mode === mode ? "meal-daymode__button meal-daymode__button--on" : "meal-daymode__button"}
            aria-pressed={current?.mode === mode}
            disabled={busy}
            onClick={() => toggle(mode)}
          >
            {current?.mode === mode ? "✓ " : ""}
            {label}
          </button>
        ))}
      </div>
      {current?.mode === "cheat" && (
        <div className="meal-daymode__cheat">
          <label className="meal-field">
            <span>炭水化物(体重1kgあたり)</span>
            <span className="meal-field__unit">
              <input type="number" inputMode="decimal" step="0.5" value={perKg} onChange={(e) => setPerKg(e.target.value)} />g
            </span>
          </label>
          <p className="note">
            {weight ? `体重 ${weight} kg × ${perKg || "?"}g = 炭水化物 ${preview !== null ? grams(preview) : "?"}g` : "体重の記録がありません"}
            {state.goal && ` ・ この日の目標 ${kcal(state.goal.kcal)} kcal(ふだんより +${kcal(state.goal.kcal - state.base.kcal)} kcal)`}
          </p>
          <button
            type="button"
            className="button--secondary button--small"
            disabled={busy || !(perKgNumber > 0) || perKgNumber === current.carbsPerKg}
            onClick={() => void send("cheat", perKgNumber)}
          >
            この量にする
          </button>
        </div>
      )}
      {current?.mode === "free" && <p className="note">今日は、いくら食べても大丈夫な日です。目標を超えても警告を出しません。</p>}
      {!current && <p className="note">この日だけ目標を変えられます(次の日は、自動でふだんの目標に戻ります)。</p>}
      {error && <p className="message message--error">{error}</p>}
    </section>
  );
}
