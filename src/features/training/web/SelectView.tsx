/**
 * 種目の選択(今のアプリの「種目を選択」を引き継ぐ)。
 * - 2026-12-16: 部位を2階層にした(ユーザー決定)。上の部位(胸・背中・脚・肩・腕・腹筋)ごとに「前回からの経過」と、標準で出す種目。
 *   種目には「横」「後ろ」のような下の部位の名前を添える(部位全体の種目には何も添えない)。
 *   「すべて表示」で、その上の部位の種目をすべて(下の部位の順に)出す。
 * - 設定で「下の部位で区切る」にした上の部位は、下の部位の見出しで区切って出す(部位全体の種目は見出しなしで先頭)。
 *   種目はいつもすべて出せて、札も付ける(2026-12-16 ユーザー決定)。
 * - 下に「種目を追加」と「部位と種目の設定」。
 * - 2026-12-17: 部位の見出しの下に、充電メーター(段階4)。目標のある部位ごとに、7日間のセット数と目標、最後からの日数と「そろそろ」。
 * - 2026-12-17(PR #93): 見出しの「前回からの経過」も日付で数える(「2日前」。時刻の「4時間前」はやめた。ユーザー決定)。
 * - 2026-12-17(PR #92): 部位の見出しの下に、下の部位ごとの「何日前」(肩なら 前・横・後ろ それぞれ。ユーザー決定)。
 * - 2026-12-17: 「すべて表示」の中で ☆ を押すと、標準で出す種目を選べる(メモの決定「部位ごとに最大10まで」。選び方は Claude の判断)。
 */
import { useEffect, useState } from "react";
import { Link } from "../../../core/web/feature-api";
import { ALL_MAJORS, chargeAlert, chargeLabel, chargeStatus, daysAgoLabel, groupBySubPart, partCharges, partRecency, toggleShown, type Catalog, type PartCharge } from "../shared/catalog";
import { majorLabel, parsePartKey, SHOWN_MAX_PER_PART, type Exercise, type MajorPartId } from "../shared/exercises";
import type { SelectState } from "../shared/types";
import { sendCatalogChange, useCatalog } from "./catalog";
import { daysBetween } from "../shared/analysis";

/** 種目に添える下の部位の名前(部位全体は空) */
export function SubLabel({ exercise }: { exercise: Exercise }) {
  const label = parsePartKey(exercise.part)?.label;
  return label ? <span className="training-sublabel">{label}</span> : null;
}

/**
 * 部位の充電メーター(段階4)。7日間のセット数を目標の幅と並べ、最後からの日数で「そろそろ」を出す。
 * ホーム(PR #93)では、名前を「肩(横)」の形にし、名前の下に「2日前」を添える(withAgo)。
 */
export function ChargeRows({ charges, withAgo = false }: { charges: PartCharge[]; withAgo?: boolean }) {
  if (charges.length === 0) return null;
  return (
    <ul className={withAgo ? "training-charge training-charge--home" : "training-charge"} aria-label="部位の充電メーター">
      {charges.map((c) => {
        const [lo, hi] = c.weeklySets;
        const scale = Math.max(hi, c.sets7) * 1.15;
        const pct = (v: number) => `${Math.min(100, (v / scale) * 100)}%`;
        const status = chargeStatus(c);
        // あと1日以下は塗る(そろそろ = 黄緑、あと1日 = 薄い黄緑。2026-12-19 ユーザー決定)
        const alert = chargeAlert(c);
        return (
          <li key={c.key} className="training-charge__row">
            {withAgo ? (
              <span className="training-charge__name">
                {chargeLabel(c)}
                <small>{daysAgoLabel(c.daysSince)}</small>
              </span>
            ) : (
              <span className="training-charge__name">{c.subLabel ?? "全体"}</span>
            )}
            <span className="training-charge__meter" aria-hidden="true">
              <span className="training-charge__band" style={{ left: pct(lo), width: `calc(${pct(hi)} - ${pct(lo)})` }} />
              <span
                className={c.sets7 >= lo ? "training-charge__fill training-charge__fill--ok" : "training-charge__fill"}
                style={{ width: pct(c.sets7) }}
              />
            </span>
            <span className="training-charge__sets">
              {c.sets7}
              <small>
                /{lo}–{hi}
              </small>
            </span>
            <span className={alert ? `training-charge__status training-charge__status--${alert}` : "training-charge__status"}>{status}</span>
            <span className="visually-hidden">
              7日間で{c.sets7}セット、目標は{lo}から{hi}セット。{c.daysSince === null ? "記録なし" : `最後から${c.daysSince}日`}。
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** 下の部位ごとの「何日前」(一度もやっていない下の部位は出さない。Claude の判断: 「なし」が並ぶと読みにくい) */
function Recency({ items }: { items: { id: string; label: string; daysSince: number | null }[] }) {
  const done = items.filter((r) => r.daysSince !== null);
  if (done.length === 0) return null;
  return (
    <ul className="training-recency" aria-label="下の部位ごとの、最後にやった日">
      {done.map((r) => (
        <li key={r.id} className="training-recency__item">
          <span className="training-recency__name">{r.label}</span>
          <span className="training-recency__days">{daysAgoLabel(r.daysSince)}</span>
        </li>
      ))}
    </ul>
  );
}

/** 標準で出すかの ☆ / ★ */
function StarButton({
  catalog,
  major,
  exercise,
  on,
  disabled,
  onChange,
}: {
  catalog: Catalog;
  major: MajorPartId;
  exercise: Exercise;
  on: boolean;
  disabled: boolean;
  onChange(ids: string[]): void;
}) {
  const next = toggleShown(catalog, major, exercise.id);
  return (
    <button
      type="button"
      className={on ? "training-star training-star--on" : "training-star"}
      aria-pressed={on}
      aria-label={`${exercise.name}を${on ? "標準で出さない" : "標準で出す"}`}
      title={next === null ? `標準で出す種目は${SHOWN_MAX_PER_PART}までです` : undefined}
      disabled={disabled || next === null}
      onClick={() => next && onChange(next)}
    >
      {on ? "★" : "☆"}
    </button>
  );
}

export function SelectView({
  apiFetch,
  featureId,
  date,
}: {
  apiFetch(path: string, init?: RequestInit): Promise<Response>;
  featureId: string;
  date: string;
}) {
  const { catalog, error } = useCatalog(apiFetch);
  const [state, setState] = useState<SelectState | null>(null);
  const [open, setOpen] = useState<Set<MajorPartId>>(new Set());
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const saveShown = async (major: MajorPartId, ids: string[] | null) => {
    setBusy(true);
    setSaveError(null);
    try {
      await sendCatalogChange(apiFetch, `/shown/${major}`, { method: "PUT", body: JSON.stringify({ ids }) });
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    let alive = true;
    apiFetch(`/select/${date}`)
      .then((r) => r.json() as Promise<SelectState>)
      .then((s) => alive && setState(s))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [apiFetch, date]);

  // ウィジェットの部位の枠から来たとき(?part=<上の部位>)は、その部位の所まで動かす(2026-12-19)
  const focus = new URLSearchParams(window.location.search).get("part");
  useEffect(() => {
    if (!catalog || !state || !focus) return;
    document.getElementById(`training-part-${focus}`)?.scrollIntoView({ block: "start" });
  }, [catalog, state, focus]);

  if (!catalog) return error ? <p className="message message--error">{error}</p> : <p className="message">読み込み中…</p>;
  const charges = state ? partCharges(catalog, date, state.weekSets, state.lastDates) : [];

  return (
    <div className="training-screen">
      {state && <p className="training-charge__legend">棒は7日間のセット数(薄い帯が目標)。間隔の目安を過ぎた部位に「そろそろ」</p>}
      {ALL_MAJORS.map((major) => {
        const all = catalog.exercisesOf(major);
        if (all.length === 0) return null;
        const isOpen = open.has(major);
        const shown = catalog.shownOf(major);
        const shownIds = new Set(shown.map((e) => e.id));
        const list = isOpen ? all : shown;
        const groups = catalog.isGrouped(major) ? groupBySubPart(catalog, major, list) : [{ part: null, exercises: list }];
        // 見出しも、下の部位の札と同じく日付で数える(PR #93。ユーザー決定。時刻で数えると、過去の日をあとから入れたときに食い違うため)
        const last = all
          .map((e) => state?.lastDates[e.id])
          .filter((v): v is string => !!v && v <= date)
          .sort()
          .at(-1);
        return (
          <section key={major} id={`training-part-${major}`} className={major === focus ? "training-part training-part--focus" : "training-part"}>
            <h3 className="training-part__head">
              {majorLabel(major)}
              <span> - {state ? (last ? daysAgoLabel(daysBetween(last, date)) : "記録なし") : "…"}</span>
            </h3>
            {state && <Recency items={partRecency(catalog, major, date, state.lastDates)} />}
            <ChargeRows charges={charges.filter((c) => c.major === major)} />
            <ul className="training-part__list">
              {groups.map(({ part, exercises }) => [
                part?.label ? (
                  <li key={`h:${part.id}`} className="training-part__sub">
                    {part.label}
                  </li>
                ) : null,
                ...exercises.map((e) => (
                  <li key={e.id} className={isOpen ? "training-part__item training-part__item--star" : "training-part__item"}>
                    <Link href={`/${featureId}/day/${date}/ex/${e.id}/`}>
                      <span>{e.name}</span>
                      <SubLabel exercise={e} />
                    </Link>
                    {isOpen && (
                      <StarButton
                        catalog={catalog}
                        major={major}
                        exercise={e}
                        on={shownIds.has(e.id)}
                        disabled={busy}
                        onChange={(ids) => void saveShown(major, ids)}
                      />
                    )}
                  </li>
                )),
              ])}
              {isOpen && (
                <li className="training-part__shown">
                  ★ は「閉じる」で出る種目({shown.length}/{SHOWN_MAX_PER_PART})
                  {catalog.isShownCustom(major) && (
                    <button type="button" className="button--secondary button--small" disabled={busy} onClick={() => void saveShown(major, null)}>
                      初期に戻す
                    </button>
                  )}
                </li>
              )}
              <li className="training-part__more">
                <button
                  type="button"
                  className="button--secondary button--small"
                  onClick={() =>
                    setOpen((prev) => {
                      const next = new Set(prev);
                      if (next.has(major)) next.delete(major);
                      else next.add(major);
                      return next;
                    })
                  }
                >
                  {isOpen ? "閉じる" : `すべて表示(${all.length})`}
                </button>
              </li>
            </ul>
          </section>
        );
      })}
      {saveError && <p className="message message--error">{saveError}</p>}
      <div className="training-select__actions">
        <Link href={`/${featureId}/day/${date}/add/`} className="training-start">
          ＋ 種目を追加
        </Link>
        <Link href={`/${featureId}/settings/`} className="training-select__settings">
          部位と種目の設定
        </Link>
      </div>
    </div>
  );
}
