/**
 * 種目の選択(今のアプリの「種目を選択」を引き継ぐ)。
 * - 2026-12-16: 部位を2階層にした(ユーザー決定)。上の部位(胸・背中・脚・肩・腕・腹筋)ごとに「前回からの経過」と、標準で出す種目。
 *   種目には「横」「後ろ」のような下の部位の名前を添える(部位全体の種目には何も添えない)。
 *   「すべて表示」で、その上の部位の種目をすべて(下の部位の順に)出す。
 * - 設定で「下の部位で区切る」にした上の部位は、下の部位の見出しで区切って出す(部位全体の種目は見出しなしで先頭)。
 *   種目はいつもすべて出せて、札も付ける(2026-12-16 ユーザー決定)。
 * - 下に「種目を追加」と「部位と種目の設定」。
 */
import { useEffect, useState } from "react";
import { Link } from "../../../core/web/feature-api";
import { ALL_MAJORS, groupBySubPart } from "../shared/catalog";
import { majorLabel, parsePartKey, type Exercise, type MajorPartId } from "../shared/exercises";
import type { SelectState } from "../shared/types";
import { useCatalog } from "./catalog";
import { elapsedLabel } from "./format";

/** 種目に添える下の部位の名前(部位全体は空) */
export function SubLabel({ exercise }: { exercise: Exercise }) {
  const label = parsePartKey(exercise.part)?.label;
  return label ? <span className="training-sublabel">{label}</span> : null;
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
  const now = Date.now();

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

  if (!catalog) return error ? <p className="message message--error">{error}</p> : <p className="message">読み込み中…</p>;

  return (
    <div className="training-screen">
      {ALL_MAJORS.map((major) => {
        const all = catalog.exercisesOf(major);
        if (all.length === 0) return null;
        const isOpen = open.has(major);
        const list = isOpen ? all : catalog.shownOf(major);
        const groups = catalog.isGrouped(major) ? groupBySubPart(catalog, major, list) : [{ part: null, exercises: list }];
        const last = all
          .map((e) => state?.lastDoneAt[e.id])
          .filter((v): v is string => !!v)
          .sort()
          .at(-1);
        return (
          <section key={major} className="training-part">
            <h3 className="training-part__head">
              {majorLabel(major)}
              <span> - {state ? elapsedLabel(last, now) : "…"}</span>
            </h3>
            <ul className="training-part__list">
              {groups.map(({ part, exercises }) => [
                part?.label ? (
                  <li key={`h:${part.id}`} className="training-part__sub">
                    {part.label}
                  </li>
                ) : null,
                ...exercises.map((e) => (
                  <li key={e.id}>
                    <Link href={`/${featureId}/day/${date}/ex/${e.id}/`}>
                      <span>{e.name}</span>
                      <SubLabel exercise={e} />
                    </Link>
                  </li>
                )),
              ])}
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
