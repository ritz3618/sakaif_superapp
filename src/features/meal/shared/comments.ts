/**
 * 食事記録の、さぶろーのひとことと週のふりかえり(第二段階。引き継ぎメモ 13-7、ユーザー決定 2026-12-08)。
 * 口調は 11 節(気圧の吹き出しと同じ。一人称は「ﾎﾞｸ」、絵文字を1つ)。文面は Claude が書いた(直すときは、ここを直す)。
 * AI で毎回作らず、用意した文面から選ぶ。同じ日の中では同じ文(開くたびに変わらない)、日ごとに順番に回す。
 *
 * 状態の優先順: 切れ食い > チートデイ > まだ記録なし > カロリー超過 > 脂質超過 > タンパク質不足(16時以降)
 *               > 夜(19時以降)なのに残りが多い(目標の4割以上)> 順調。目標が無ければ、目標を決めてもらう文。
 * 時間帯: 朝(〜10時台)・昼(11〜16時台)・夜(17時〜)。「まだ記録なし」と「順調」だけ、時間帯で言い方を変える。
 */
import { pfcAchievement } from "./nutrition";
import type { DayModeId, Goal, Nutrients, WeekSummary } from "./types";

export type TimeOfDay = "morning" | "day" | "night";

export type MealSituation =
  | "no_goal"
  | "free"
  | "cheat"
  | "empty"
  | "over_kcal"
  | "over_fat"
  | "low_protein"
  | "room_left"
  | "on_track";

export function timeOfDay(hour: number): TimeOfDay {
  return hour < 11 ? "morning" : hour < 17 ? "day" : "night";
}

/** タンパク質不足とみなす割合(16時以降に、目標の7割未満) */
const LOW_PROTEIN_RATE = 0.7;
const LOW_PROTEIN_HOUR = 16;
/** 夜に「残りが多い」とみなす割合(19時以降に、目標の4割以上が残っている) */
const ROOM_LEFT_RATE = 0.4;
const ROOM_LEFT_HOUR = 19;

export function mealSituation(input: { goal: Goal | null; dayMode: DayModeId | null; entries: number; intake: Nutrients; hour: number }): MealSituation {
  if (input.dayMode === "free") return "free";
  if (!input.goal) return "no_goal";
  if (input.dayMode === "cheat") return "cheat";
  if (input.entries === 0) return "empty";
  const { goal, intake } = input;
  if (intake.kcal > goal.kcal) return "over_kcal";
  const a = pfcAchievement(intake, goal);
  if (a.fat === "over") return "over_fat";
  if (input.hour >= LOW_PROTEIN_HOUR && intake.protein < goal.protein * LOW_PROTEIN_RATE) return "low_protein";
  if (input.hour >= ROOM_LEFT_HOUR && goal.kcal - intake.kcal >= goal.kcal * ROOM_LEFT_RATE) return "room_left";
  return "on_track";
}

type Lines = readonly string[];

export const MEAL_COMMENT_LINES: Record<Exclude<MealSituation, "empty" | "on_track">, Lines> & Record<"empty" | "on_track", Record<TimeOfDay, Lines>> = {
  no_goal: [
    "目標を決めてくれたら、ﾎﾞｸがあと何kcalか見張るよ🔭",
    "右上の鉛筆から目標を決めよ。ﾎﾞｸも計算手伝う🧮",
    "目標があると、ﾎﾞｸの見張りがもっと役に立つんだ🦕",
  ],
  free: [
    "今日は切れ食いの日！好きなものをおいしく食べよ🍰",
    "今日は数字は気にしなくていいよ。ﾎﾞｸも一緒に食べる🍖",
    "思いっきり楽しんでね。明日からまたﾎﾞｸと一緒にがんばろ🦕",
  ],
  cheat: [
    "チートデイだから、炭水化物をしっかりね。ﾎﾞｸはおにぎり派🍙",
    "今日は代謝を起こす日！ごはんも麺も遠慮しないで🍜",
    "炭水化物いっぱいの日だよ。脂っこいのは控えめがコツ🍠",
  ],
  over_kcal: [
    "今日はちょっと多めだったね。明日の朝はあっさりでいこ🍵",
    "超えちゃっても大丈夫。週でならせばいいんだよ📅",
    "おいしかったならよし！ﾎﾞｸは食後のおさんぽ行ってくる🐾",
  ],
  over_fat: [
    "脂質がちょっと多めかも。次はあっさりめにしよ🥗",
    "揚げ物が続いたかな？次は焼き・蒸しがおすすめだよ🐟",
    "脂質は目標を超えたよ。ﾎﾞｸは鶏むね肉を推しとく🐔",
  ],
  low_protein: [
    "たんぱく質がまだ足りてないよ。夜はお肉かお魚にしよ🍗",
    "あとでたんぱく質を足そう。卵や豆腐でもいいよ🥚",
    "たんぱく質が控えめだね。ﾎﾞｸはヨーグルトをすすめとく🥛",
  ],
  room_left: [
    "まだ余裕があるよ。夜はちょっと豪華にいっていいんじゃない？🍽️",
    "残りがけっこうあるね。食べ忘れてないかﾎﾞｸは心配🦕",
    "今日は控えめだったね。ちゃんと食べて寝よ🌙",
  ],
  empty: {
    morning: [
      "おはよう！朝ごはんを記録しよ。ﾎﾞｸはもう食べた🍞",
      "朝ごはん食べた？記録するとﾎﾞｸが見張れるよ👀",
      "今日もよろしくね。まずは朝ごはんから🌅",
    ],
    day: [
      "まだ記録がないみたい。お昼は何を食べた？🍱",
      "食べたものを記録してくれたら、ﾎﾞｸが計算するよ🧮",
      "記録はあとからでも大丈夫。思い出したら入れてね📝",
    ],
    night: [
      "今日の記録がまだだよ。思い出せる分だけでも入れよ📝",
      "夜ごはんの前に、今日の分を入れておくと安心だよ🌙",
      "記録がないとﾎﾞｸの見張りがひまなんだ…😴",
    ],
  },
  on_track: {
    morning: [
      "いいスタート！この調子でいこ☀️",
      "朝からちゃんと記録えらい。ﾎﾞｸは見習う🦕",
      "順調だよ。お昼も楽しみだね🍙",
    ],
    day: [
      "ここまで順調！夜の分もちゃんと残ってるよ👍",
      "バランスいい感じ。ﾎﾞｸも同じのが食べたい😋",
      "いいペース。おやつは計画的にね🍪",
    ],
    night: [
      "今日はいい感じにまとまったね。おつかれさま🌙",
      "目標どおり！ﾎﾞｸは拍手してる👏",
      "いい1日だったね。明日もこの調子でいこ✨",
    ],
  },
};

/** 日付の通し番号で、その日の文を選ぶ(1日の間は同じ、前の日とは違う) */
function pick(lines: Lines, dayNumber: number): string {
  return lines[((dayNumber % lines.length) + lines.length) % lines.length]!;
}

export function mealComment(situation: MealSituation, hour: number, dayNumber: number): string {
  if (situation === "empty" || situation === "on_track") return pick(MEAL_COMMENT_LINES[situation][timeOfDay(hour)], dayNumber);
  return pick(MEAL_COMMENT_LINES[situation], dayNumber);
}

const OVER_NAMES = { kcal: "カロリー", fat: "脂質", carbs: "炭水化物" } as const;

/** 先週のふりかえり(さぶろーの口調で、数行) */
export function weeklyReviewLines(week: WeekSummary): string[] {
  if (week.recordedDays === 0) return ["先週は記録がなかったみたい。今週はﾎﾞｸと一緒にがんばろ🦕"];
  const lines: string[] = [];
  lines.push(
    week.judgedDays > 0
      ? `先週は${week.recordedDays}日記録してくれたね。P・F・Cぜんぶ達成は${week.achievedDays}日だよ📅`
      : `先週は${week.recordedDays}日記録してくれたね📅`,
  );
  if (week.avgIntake && week.avgGoal) {
    const diff = Math.round(week.avgIntake.kcal - week.avgGoal.kcal);
    const avgKcal = Math.round(week.avgIntake.kcal).toLocaleString("ja-JP");
    if (Math.abs(diff) <= week.avgGoal.kcal * 0.05) lines.push(`1日平均${avgKcal}kcalで、ほぼ目標どおり！`);
    else lines.push(`1日平均${avgKcal}kcalで、目標より${Math.abs(diff).toLocaleString("ja-JP")}kcal${diff > 0 ? "多め" : "少なめ"}だったよ`);
  }
  const worst = (Object.keys(OVER_NAMES) as (keyof typeof OVER_NAMES)[]).reduce((a, b) => (week.overDays[b] > week.overDays[a] ? b : a));
  if (week.overDays[worst] > 0) lines.push(`いちばん超えがちだったのは${OVER_NAMES[worst]}(${week.overDays[worst]}日)。今週はそこだけ気をつけてみよ`);
  if (week.weightChange !== null) {
    const kg = Math.abs(week.weightChange).toFixed(1);
    lines.push(Math.abs(week.weightChange) < 0.1 ? "体重はほとんど変わらなかったよ" : `体重は1週間で${kg}kg${week.weightChange < 0 ? "減るペース" : "増えるペース"}だよ`);
  }
  const rate = week.judgedDays > 0 ? week.achievedDays / week.judgedDays : 0;
  lines.push(rate >= 0.7 ? "すごくいい週だった！ﾎﾞｸも鼻が高い🦕" : rate >= 0.4 ? "いい感じ。今週はもう1日、達成を増やそ✨" : "記録できただけでもえらいよ。今週もﾎﾞｸが見張るね🔭");
  return lines;
}
