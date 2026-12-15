/**
 * 種目の選択(今のアプリの「種目を選択」を引き継ぐ。2026-12-16)。
 * 部位ごとに「前回からの経過」と、標準で出す種目。「すべて表示」で、その部位の種目をすべて出す。
 * 標準で出す種目を設定で変える画面は、まだ無い(初期値は今のアプリで出している種目)。
 */
import { useEffect, useState } from "react";
import { Link } from "../../../core/web/feature-api";
import { BODY_PARTS, DEFAULT_SHOWN, EXERCISES, type BodyPartId } from "../shared/exercises";
import type { SelectState } from "../shared/types";
import { elapsedLabel } from "./format";

/** 部位の並び(今のアプリと同じ 胸・背中・脚・肩・腕 の順に、分けた部位を続ける) */
const PART_ORDER: readonly BodyPartId[] = [
  "chest",
  "back",
  "legs",
  "shoulder_side",
  "shoulder_rear",
  "shoulder_front",
  "biceps",
  "triceps",
  "abs",
  "traps",
  "lower_back",
  "forearm",
];

export function SelectView({
  apiFetch,
  featureId,
  date,
}: {
  apiFetch(path: string, init?: RequestInit): Promise<Response>;
  featureId: string;
  date: string;
}) {
  const [state, setState] = useState<SelectState | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set());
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

  return (
    <div className="training-screen">
      {PART_ORDER.map((id) => BODY_PARTS.find((p) => p.id === id)!).map((part) => {
        const all = EXERCISES.filter((e) => e.part === part.id);
        if (all.length === 0) return null;
        const shown = DEFAULT_SHOWN[part.id] ?? [];
        const isOpen = open.has(part.id);
        const list = isOpen ? all : all.filter((e) => shown.includes(e.id)).sort((a, b) => shown.indexOf(a.id) - shown.indexOf(b.id));
        const last = all
          .map((e) => state?.lastDoneAt[e.id])
          .filter((v): v is string => !!v)
          .sort()
          .at(-1);
        return (
          <section key={part.id} className="training-part">
            <h3 className="training-part__head">
              {part.label}
              <span> - {state ? elapsedLabel(last, now) : "…"}</span>
            </h3>
            <ul className="training-part__list">
              {list.map((e) => (
                <li key={e.id}>
                  <Link href={`/${featureId}/day/${date}/ex/${e.id}/`}>{e.name}</Link>
                </li>
              ))}
              <li className="training-part__more">
                <button
                  type="button"
                  className="button--secondary button--small"
                  onClick={() =>
                    setOpen((prev) => {
                      const next = new Set(prev);
                      if (next.has(part.id)) next.delete(part.id);
                      else next.add(part.id);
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
    </div>
  );
}
