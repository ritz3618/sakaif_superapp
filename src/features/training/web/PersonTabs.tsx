/**
 * 記録する人のタブ(2026-12-19)。家族が2人以上いるときだけ出す。サカミルの人のタブと同じ形。
 * 下にスクロールしても、だれの記録を見ているか分かるように、共通ヘッダーのすぐ下に付けておく。
 * 本人以外を選んでいるときは、タブの帯を筋トレの色にして、本人の記録と見間違えないようにする。
 */
import { selectPerson, type TrainingPerson } from "./person";

export function PersonTabs({ family, current }: { family: TrainingPerson[]; current: TrainingPerson | null }) {
  return (
    <nav className={current && !current.self ? "training-people training-people--other" : "training-people"} aria-label="記録する人" data-noswipe>
      {family.map((p) => {
        const on = current?.id === p.id;
        return (
          <button key={p.id} type="button" className={on ? "training-person training-person--on" : "training-person"} aria-current={on} onClick={() => selectPerson(p.id)}>
            {p.self ? "自分" : p.name}
          </button>
        );
      })}
      {current && !current.self && <span className="training-people__note">{current.name}の記録</span>}
    </nav>
  );
}
