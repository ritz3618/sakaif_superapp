/**
 * 週のセット数のグラフ(段階4。2026-12-17 PR #90。見せ方は Claude の判断)。
 * 部位ごとのカレンダーの下に、選んだ部位の、週(日曜から)ごとのセット数を12週分。
 * - 目標のある部位は、目安の下限に点線を引き、右に「目安 12〜16」と書く(棒が線を越えていれば足りている)。
 * - 押した週の値を右上に出す。週を選ぶと、同じ画面のほかのグラフも同じ週になる。
 * - 今週(途中の週)は薄く描く。下の「数字で見る」で表にもなる。
 */
import { useState } from "react";
import { BarChart } from "../../../core/web/feature-api";
import { weeklySeries, type Catalog } from "../shared/catalog";
import type { MajorPartId } from "../shared/exercises";
import type { HistoryState } from "../shared/types";

const md = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8))}`;

export function WeeklySets({ state, catalog, tab }: { state: HistoryState; catalog: Catalog; tab: MajorPartId | "all" }) {
  const [selected, setSelected] = useState<number | null>(null);
  const series = weeklySeries(catalog, state.weeks, tab);
  const labels = state.weeks.map((w) => md(w.start));
  const lastStart = state.weeks.at(-1)?.start;
  // 最後の週が土曜まで来ていなければ、途中の週
  const partial = state.weeks.map((w) => w.start === lastStart && new Date(`${state.weeksEnd}T00:00:00Z`).getUTCDay() !== 6);
  return (
    <section className="training-weekly" aria-label="週のセット数">
      <h3>週のセット数(12週)</h3>
      {series.map((s) => (
        <BarChart
          key={s.key}
          title={s.label}
          labels={labels}
          values={s.values}
          partial={partial}
          reference={s.weeklySets ? { value: s.weeklySets[0], label: `目安 ${s.weeklySets[0]}〜${s.weeklySets[1]}` } : null}
          format={(v) => `${v}セット`}
          tick={(v) => String(v)}
          selected={selected}
          onSelect={setSelected}
          height={110}
        />
      ))}
      <details className="training-trend__table">
        <summary>数字で見る</summary>
        <table>
          <thead>
            <tr>
              <th scope="col">週</th>
              {series.map((s) => (
                <th key={s.key} scope="col">
                  {s.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[...state.weeks.keys()].reverse().map((i) => (
              <tr key={i}>
                <th scope="row">{labels[i]}〜</th>
                {series.map((s) => (
                  <td key={s.key}>{s.values[i]}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}
