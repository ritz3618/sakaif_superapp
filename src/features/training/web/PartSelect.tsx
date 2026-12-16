/**
 * 部位を選ぶ(上の部位ごとにまとめた選択肢。2026-12-16)。
 * 部位全体の項目は「肩(部位全体)」と出す(選択肢の中だけ。種目の一覧には名前を出さない。ユーザー決定)。
 */
import type { Catalog } from "../shared/catalog";
import { MAJOR_PARTS, type MajorPartId, type SubPart } from "../shared/exercises";

export function subPartOptionLabel(p: SubPart, majorText: string): string {
  return p.label ? `${majorText}・${p.label}` : `${majorText}(部位全体)`;
}

export function PartSelect({
  catalog,
  value,
  onChange,
  majors,
}: {
  catalog: Catalog;
  value: string;
  onChange(part: string): void;
  /** 選べる上の部位(省略ですべて) */
  majors?: readonly MajorPartId[];
}) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      {MAJOR_PARTS.filter((m) => !majors || majors.includes(m.id)).map((m) => (
        <optgroup key={m.id} label={m.label}>
          {catalog.subParts(m.id).map((p) => (
            <option key={p.id} value={p.id}>
              {subPartOptionLabel(p, m.label)}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}
