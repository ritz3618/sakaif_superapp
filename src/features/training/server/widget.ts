/**
 * iPhone のウィジェットの「筋トレ」パネル(中サイズ)。Scriptable のウィジェットの Parameter に「筋トレ」と書くと出る。
 * - 2026-12-19 PR #102: 最初の形(7日間の負荷量・部位3つ・ボタン5つ)。
 * - 2026-12-19 作り直し(ユーザー決定「負荷量はこんなに大々的にいらない。ほしいのは各部位の進捗と記録への動線。ボタンもこんなにいらない」):
 *   - 負荷量はやめる。
 *   - 部位の状況の部位を、小さな枠で4列×2段(8つまで)に並べる。並びはホームの「部位の状況」と同じ(場所が変わらない方が読みやすい。Claude の判断)。
 *     目標が9つ以上あるときは、いまやるとよい順(rankCharges)の上から8つを、同じ並びで出す。
 *     枠は、7日間のセット数・棒(区切りは目標の上限)・「そろそろ」か「〇日前」と目標の幅。
 *   - 部位の枠を押すと、その日の種目の選択を、その部位の所で開く(記録への動線。Claude の判断)。
 *   - ボタンは「記録する」(今日の種目の選択)と「続き」(いちばん最近の種目)の2つだけ。
 *   - 押し先は、押したときに画面が調べて開く(/go/today/)。ウィジェットの更新は遅れるので、日付や種目を埋め込まない。
 * - 2026-12-19 3つめの形(ユーザー決定「続きボタンも不要。記録ボタンはもう少し小さく。空いた枠も使って各情報を大きく。
 *   肩横・肩後は 肩・横、肩・後。分かれている部位は枠線の色をそろえる。最大10、何を出すかは設定で。8つが初期値。
 *   何日前・あと何日の表記。あと1日以下は塗りつぶし、あと1日とそろそろは違う色」):
 *   - ボタンは「記録する」だけ。上の段の右に小さく(左は「7日間のセット数」。枠の数字が何かの説明)。
 *   - 枠は4段: 名前と7日間のセット数、棒、「あと2日」「そろそろ」「記録なし」、「2日前」と目標の幅。
 *   - 枠線は上の部位の色(棒と同じ色)。そろそろ(記録なしも)は黄緑、あと1日は橙で塗る(アプリの「そろそろ」と同じ黄緑。Claude の判断)。
 * - 2026-12-19 見た目を整えた(ユーザーの指摘「チグハグで色が多くてごちゃごちゃ」。Claude の判断):
 *   - 部位の色は、枠の左の細い帯だけに使う(枠線と色つきの棒をやめた)。
 *   - 文字と棒は1色。「下限に届いたら緑」の文字色もやめた(意味が読み取れないため。届いたかは棒と区切りで分かる)。
 *   - 塗りは黄緑1色の濃さで分ける: そろそろ(記録なしも)は黄緑で塗る、あと1日は黄緑を薄く重ねる。
 * - 2026-12-20(ユーザー決定): 「7日間のセット数」の見出しをやめ、「記録する」を大きく。部位の名前を大きく、そろそろ・あと1日は文字も太く大きく。
 *   大サイズは Parameter「食事+筋トレ」で、食事と筋トレの中サイズを上下に足し合わせたもの(ボタンは高く)。
 * - 2026-12-20 大サイズ(ユーザー決定): 筋トレを上、食事を下に(Parameter「筋トレ+食事」)。「記録する」は出さず、部位の枠を押すと今日の記録、
 *   枠の外を押すと筋トレのホーム。枠はやや低く、名前の大きさをそろえ、部位の絵を付ける。
 *   - 出す部位は、設定の「ウィジェットに出す部位」で選ぶ(10まで)。選んでいなければ自動(下の widgetCharges)。
 *   - 列と段は、数に合わせて文字がいちばん大きくなる形(中サイズは 8 → 4×2、10 → 5×2、6 → 3×2、4 → 2×2)。
 * - 2026-12-21 大サイズ(ユーザー決定): 名前を大きく、絵は人の形(body.<部位>)に、セット数と目安は「6 / 10–14」と1つに、
 *   一言は「あと1日・3日前」と「・」でつなぐ(この幅を取るため、枠は横に広い2列。描き方は共通部分)。
 *   上に今の期と大会までの日数の1行(ホームと同じ文)。
 * - 2026-12-21 大サイズ(ユーザー決定): 棒をセット数の左に、絵を少し大きく、絵と名前は上下の真ん中に、「・3日前」は薄く。
 *   上の1行は、大会の日も「(2027年5月10日)」と添え、大会が無ければ「大会まで −」。左右の真ん中に置き、両側に細線。
 * - 2026-12-21(ユーザー決定): 1行の体重の変化は3つの期(増量期: 前回の増量期の最大 → 直前の減量期の最小 → 最新。減量期は逆)。
 *   上下の入れ替えは Parameter「筋トレ+食事」で。1行は、どちらの順でも2つの領域の間に出る(Claude の判断。描き方は共通部分)。
 * - 2026-12-21(ユーザー依頼): 大サイズの枠は棒をやめ、「あと何日」と「何日前」を全部の枠で同じ大きさに、間隔の目安「/ 6日毎」を添える。
 *   並びは「名前 …… 8 / 8–12」「あと2日 …… 4日前 / 6日毎」(右の2つは「いまの値 / 目安」でそろえた。Claude の判断)。
 *   上の1行の大会は、設定の大会名と場所を使い「〇〇まであと140日(5月10日)@場所」(無ければ「大会」「-」)。
 * - 2026-12-21(ユーザー依頼): 絵は部位に少し寄せる(脚なら下半身。描き方は共通部分)。名前はほんの少し小さく。
 *   塗りは あと2日 → あと1日 → そろそろ の順に濃く(グラデーション)、そろそろから3日たったらサンゴ色で警告(chargeLevel)。
 * - ウィジェットは、使っている本人の記録と設定だけ(家族のタブとは関係ない)。
 */
import type { WidgetGauge, WidgetPanelValue } from "../../../core/shared/widget";
import { chargeAlert, chargeLabel, chargeStatus, daysLeft, WIDGET_PARTS_AUTO, WIDGET_PARTS_MAX, type PartCharge } from "../shared/catalog";
import { majorLabel } from "../shared/exercises";

export const TRAINING_PANEL_KEY = "week";

/**
 * 上の部位の色(枠の左の帯。ロック画面などの棒の色にも使う)。黄緑で塗った枠の上でも見えるよう、黄緑に近い色は使わない。
 * Scriptable の絵の中ではダーク・ライトで変わる色が使えないので、どちらの背景でも読める中間の色
 */
const PART_COLORS: Record<PartCharge["major"], string> = {
  chest: "#f76707",
  back: "#1c7ed6",
  legs: "#7950f2",
  shoulders: "#0ca678",
  arms: "#e64980",
  abs: "#f59f00",
};

/**
 * 上の部位の絵(大サイズに重ねたときだけ出る)。
 * 2026-12-20 ユーザー決定「各部位にアイコン」で SF Symbols の運動の絵にした。
 * 2026-12-21 ユーザー依頼「もう少しそれっぽいものに」で、人の形にその部位を塗った絵(iPhone 側で描く body.<部位>)に変えた
 */
export const PART_ICONS: Record<PartCharge["major"], string> = {
  chest: "body.chest",
  back: "body.back",
  legs: "body.legs",
  shoulders: "body.shoulders",
  arms: "body.arms",
  abs: "body.abs",
};

/** 塗りの色(アプリの「そろそろ」と同じ黄緑)。そろそろはこの色で塗り、あと1日・あと2日は薄く重ねる */
export const ALERT_FILL = "#c6f432";
/**
 * そろそろになってから3日たった部位の色(2026-12-21 ユーザー依頼「赤っぽい色の背景で警告。色味は全体の調和がとれるように」)。
 * 黄緑と同じくらい明るいサンゴ色(中の文字は黒っぽい色のまま読める。真っ赤は黄緑の横で強すぎるため。Claude の判断)
 */
export const OVERDUE_FILL = "#ff8a7a";
/** そろそろになってから何日で警告にするか */
export const OVERDUE_DAYS = 3;

export type ChargeLevel = "overdue" | "due" | "soon1" | "soon2";

/**
 * 枠の塗りの段階(2026-12-21 ユーザー依頼「2日前、1日前、そろそろでグラデーション」)。
 * あと2日 → ごく薄い黄緑、あと1日 → 薄い黄緑、そろそろ(記録なしも) → 黄緑、そろそろから3日 → サンゴ色
 */
export function chargeLevel(c: Pick<PartCharge, "daysSince" | "intervalDays" | "due">): ChargeLevel | null {
  const left = daysLeft(c);
  if (left !== null && left <= -OVERDUE_DAYS) return "overdue";
  const alert = chargeAlert(c);
  if (alert === "due") return "due";
  if (alert === "soon") return "soon1";
  return left === 2 ? "soon2" : null;
}

const LEVEL_FILL: Record<ChargeLevel, { fill: string; fillTone: "solid" | "soft" | "faint" }> = {
  overdue: { fill: OVERDUE_FILL, fillTone: "solid" },
  due: { fill: ALERT_FILL, fillTone: "solid" },
  soon1: { fill: ALERT_FILL, fillTone: "soft" },
  soon2: { fill: ALERT_FILL, fillTone: "faint" },
};

/** 枠に入る短い名前。肩は「肩・横」のように、ほかは下の部位の名前だけ(上の部位は枠線の色で分かる)。5文字まで */
export function shortPartLabel(c: Pick<PartCharge, "major" | "subLabel">): string {
  if (!c.subLabel) return majorLabel(c.major);
  const name = c.major === "shoulders" ? `肩・${c.subLabel.replace(/ろ$/, "")}` : c.subLabel;
  return [...name].slice(0, 5).join("");
}

/** いまやるとよい順に並べる(上のコメントの順) */
export function rankCharges(charges: readonly PartCharge[]): PartCharge[] {
  const group = (c: PartCharge) => (c.due && c.daysSince !== null ? 0 : c.sets7 < c.weeklySets[0] ? 1 : c.daysSince === null ? 2 : 3);
  const overdue = (c: PartCharge) => (c.daysSince ?? 0) / Math.max(1, c.intervalDays);
  const shortfall = (c: PartCharge) => 1 - c.sets7 / Math.max(1, c.weeklySets[0]);
  return [...charges].sort((a, b) => {
    const g = group(a) - group(b);
    if (g !== 0) return g;
    if (group(a) === 0) return overdue(b) - overdue(a);
    if (group(a) === 1) return shortfall(b) - shortfall(a) || (b.daysSince ?? 0) - (a.daysSince ?? 0);
    return (b.daysSince ?? 0) - (a.daysSince ?? 0);
  });
}

/**
 * 部位の枠。値は7日間のセット数。棒の区切りは目標の上限(上限を超えた分は赤くなる = やりすぎ。Claude の判断)。
 * 一言は「あと2日」「そろそろ」「記録なし」(下限に届いていれば緑)、その下に「2日前」と目標の幅
 */
function partGauge(c: PartCharge): WidgetGauge {
  const [lo, hi] = c.weeklySets;
  const alert = chargeAlert(c);
  const level = chargeLevel(c);
  return {
    label: shortPartLabel(c),
    value: c.sets7,
    goal: hi > 0 ? hi : null,
    valueText: String(c.sets7),
    goalText: `${lo}–${hi}`,
    note: chargeStatus(c),
    note2: c.daysSince === null ? null : c.daysSince === 0 ? "今日" : `${c.daysSince}日前`,
    // 間隔の目安(2026-12-21 ユーザー依頼「何日間隔が目安かも記載」。大サイズだけに出る)
    note2Goal: `${c.intervalDays}日毎`,
    shortNote: alert === "due" ? "そろそろ" : alert === "soon" ? "あと1日" : null,
    tone: alert === "due" ? "warn" : c.sets7 >= lo && lo > 0 ? "ok" : "normal",
    color: PART_COLORS[c.major],
    accent: PART_COLORS[c.major],
    icon: PART_ICONS[c.major],
    fill: level ? LEVEL_FILL[level].fill : null,
    fillTone: level ? LEVEL_FILL[level].fillTone : null,
    // 押すと、その日の種目の選択を、この部位の所で開く
    subPath: `go/today/?part=${c.major}`,
  };
}

export interface TrainingPanelInput {
  /** ホームの「部位の状況」と同じ並び */
  charges: readonly PartCharge[];
  /** 今日の記録があるか */
  trainedToday: boolean;
  /** 設定で選んだ、出す部位(目標のキー)。無いか空なら自動 */
  widgetParts?: readonly string[];
  /** 今の期と大会までの日数の1行(大サイズに重ねたときだけ出す。無ければ出さない) */
  phase?: string | null;
}

/**
 * 出す部位。設定で選んでいれば、その部位をホームの並びで(10まで。目標を変えて無くなったものは飛ばす。全部無ければ自動)。
 * 自動は8つまで。多ければ、いまやるとよい順の上から8つを、元の並びで
 */
export function widgetCharges(charges: readonly PartCharge[], chosen?: readonly string[]): PartCharge[] {
  if (chosen && chosen.length > 0) {
    const picked = charges.filter((c) => chosen.includes(c.key)).slice(0, WIDGET_PARTS_MAX);
    if (picked.length > 0) return picked;
  }
  if (charges.length <= WIDGET_PARTS_AUTO) return [...charges];
  const keep = new Set(rankCharges(charges).slice(0, WIDGET_PARTS_AUTO).map((c) => c.key));
  return charges.filter((c) => keep.has(c.key));
}

/** パネルを作る(純粋な計算。テストで確かめる) */
export function trainingPanel(input: TrainingPanelInput): WidgetPanelValue {
  const due = rankCharges(input.charges).filter((c) => c.due && c.daysSince !== null);
  return {
    key: TRAINING_PANEL_KEY,
    // 見出しは出さない(2026-12-20 ユーザー決定「7日間のセット数という文字はいらない。その分ボタンを大きく」)
    title: null,
    total: null,
    gauges: widgetCharges(input.charges, input.widgetParts).map(partGauge),
    buttons: [{ icon: "plus.circle.fill", label: "記録する", caption: "記録する", subPath: "go/today/", done: input.trainedToday }],
    buttonStyle: "header",
    inline: due.length > 0 ? `${due.slice(0, 3).map((c) => chargeLabel(c)).join("・")}そろそろ` : "そろそろの部位なし",
    subPath: null,
    message: input.charges.length === 0 ? "設定の「部位の目標」で目標を決めると、部位の進み具合が出ます" : null,
    // 大サイズに重ねたときの上の1行(2026-12-21 ユーザー決定。ホームと同じ文)
    caption: input.phase ?? null,
  };
}
