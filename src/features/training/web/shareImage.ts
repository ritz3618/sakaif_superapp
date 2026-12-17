/**
 * その日のトレーニングを1枚の画像にする(共有用)。
 * 2026-12-16 に今のアプリ(筋トレMEMO)の共有画像を参考に作ったが、「元のアプリと同じすぎる。見やすさ・分かりやすさ・キャッチーさが大事」
 * (2026-12-17 ユーザー依頼)で、作り直した(見せ方は Claude の判断)。
 * - 表(番号・重さ × 回数・1RM の行)をやめ、ひと目で分かる形にする:
 *   1. いちばん大きく「その日の総負荷量」(何トン持ち上げたか)。その下に 種目・セット・回数・時間。
 *   2. 部位の内訳(負荷量の割合)を、部位ごとの色の帯で。
 *   3. 自己ベストを更新した種目は、ライムの札にまとめて先に出す(前の自己ベストからの伸びも)。
 *   4. 種目ごとに、セットを棒で並べる(高さが重さ、上に重さ、下に回数)。その日いちばんのセットはライムで光らせる。
 *      ピラミッドで上げたのか、同じ重さで回したのかが、数字を読まなくても分かる。
 * - 地は黒に近い緑。SNS の白い画面の中で目立つように(アプリのライムと同じ系統)。
 * - 消費カロリーは入れない(体重を推測できてしまうため。Claude の判断)。
 * 画像は端末の中で作る(サーバーの負担なし)。
 */
import { setOneRm } from "../shared/calc";
import type { Catalog } from "../shared/catalog";
import { majorLabel, MAJOR_PARTS, parsePartKey, partLabel, type Exercise, type MajorPartId } from "../shared/exercises";
import type { DayState, TrainingSet } from "../shared/types";
import { kg } from "./format";

const W = 1080;
const PAD = 56;
const FONT = '"Hiragino Sans", "Hiragino Kaku Gothic ProN", "Noto Sans JP", system-ui, sans-serif';
const C = {
  bg: "#0d1206",
  card: "#182010",
  line: "#2c3819",
  text: "#f3f7e8",
  muted: "#97a386",
  lime: "#c6f432",
  ink: "#16200a",
};
/** 部位の色(暗い地の上で見分けやすい6色) */
const PART_COLORS: Record<MajorPartId, string> = {
  chest: "#c6f432",
  back: "#3ddbd0",
  legs: "#ff9f43",
  shoulders: "#a98bff",
  arms: "#ff6b9e",
  abs: "#ffd43b",
};
const UNKNOWN_COLOR = "#97a386";

// 高さ
const HEAD_H = 190;
const HERO_H = 300;
const STATS_H = 130;
const PARTS_H = 190;
const PR_HEAD_H = 92;
const PR_ROW_H = 64;
const EX_HEAD_H = 120;
const BARS_H = 230;
const GAP = 28;
const FOOTER_H = 110;

interface ExModel {
  exercise: Exercise | undefined;
  name: string;
  major: MajorPartId | null;
  color: string;
  sets: TrainingSet[];
  rms: (number | null)[];
  best: number | null;
  prior: number | undefined;
  record: boolean;
  load: number;
}

function models(day: DayState, catalog: Catalog): ExModel[] {
  return day.exercises
    .map(({ exerciseId, sets: all }) => {
      // やらなかったセット(予定だけ)は画像に出さない
      const sets = all.filter((s) => s.reps !== null);
      const exercise = catalog.find(exerciseId);
      const major = exercise ? (parsePartKey(exercise.part)?.major ?? null) : null;
      const rms = sets.map((s) => (exercise ? setOneRm(exercise, s) : null));
      const values = rms.filter((v): v is number => v !== null);
      const best = values.length > 0 ? Math.max(...values) : null;
      const prior = day.bests[exerciseId];
      return {
        exercise,
        name: exercise?.name ?? exerciseId,
        major,
        color: major ? PART_COLORS[major] : UNKNOWN_COLOR,
        sets,
        rms,
        best,
        prior,
        // 前の記録があって、それを超えたときだけ(初めての種目は「更新」と言わない)
        record: best !== null && prior !== undefined && best > prior + 1e-9,
        load: sets.reduce((sum, s) => sum + (s.load ?? 0), 0),
      };
    })
    .filter((m) => m.sets.length > 0);
}

const one = (v: number) => (Math.round(v * 10) / 10).toFixed(1);

function isBodyweight(e: Exercise | undefined) {
  return e?.method === "bodyweight" || e?.method === "bodyweight_unilateral";
}

/** 棒の高さに使う値(重さ。自重は体重込み、時間の種目は秒数) */
function barValue(s: TrainingSet, e: Exercise | undefined): number {
  if (e?.method === "time") return s.reps ?? 0;
  if (isBodyweight(e)) return (s.bodyKg ?? 60) * (e?.bodyFactor ?? 1) + (s.weight ?? 0);
  return s.weight ?? 0;
}

/** 棒の上の文字 */
function barTop(s: TrainingSet, e: Exercise | undefined): string {
  if (e?.method === "time") return s.reps === null ? "−" : `${s.reps}秒`;
  if (isBodyweight(e)) return s.weight ? `+${kg(s.weight)}` : "自重";
  return s.weight === null ? "−" : kg(s.weight);
}

/** その日いちばんのセット(推定1RM が最大。出せない種目は重さ × 回数が最大) */
function topIndex(m: ExModel): number {
  if (m.best !== null) return m.rms.findIndex((v) => v !== null && Math.abs(v - m.best!) < 1e-9);
  let idx = -1;
  let top = -1;
  m.sets.forEach((s, i) => {
    if (s.reps === null) return;
    const v = barValue(s, m.exercise) * (m.exercise?.method === "time" ? 1 : s.reps);
    if (v > top) {
      top = v;
      idx = i;
    }
  });
  return idx;
}

function topText(m: ExModel): string {
  const i = topIndex(m);
  const s = m.sets[i];
  if (!s) return "";
  if (m.exercise?.method === "time") return `${s.reps}秒`;
  const w = isBodyweight(m.exercise) ? (s.weight ? `自重+${kg(s.weight)}kg` : "自重") : `${kg(s.weight ?? 0)}kg`;
  return `${w} × ${s.reps}`;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function font(ctx: CanvasRenderingContext2D, size: number, weight = 400) {
  ctx.font = `${weight} ${size}px ${FONT}`;
}

/** 幅に収まらなければ末尾を「…」にする */
function fit(ctx: CanvasRenderingContext2D, text: string, width: number): string {
  if (ctx.measureText(text).width <= width) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > width) t = t.slice(0, -1);
  return `${t}…`;
}

function dateTitle(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  return `${d.getUTCMonth() + 1}月${d.getUTCDate()}日(${"日月火水木金土"[d.getUTCDay()]})`;
}

/** 部位ごとの負荷量の割合(多い順) */
function partShares(ms: readonly ExModel[]): { major: MajorPartId; load: number; share: number }[] {
  const total = ms.reduce((s, m) => s + m.load, 0);
  if (total <= 0) return [];
  return MAJOR_PARTS.map((p) => ({ major: p.id, load: ms.filter((m) => m.major === p.id).reduce((s, m) => s + m.load, 0) }))
    .filter((p) => p.load > 0)
    .map((p) => ({ ...p, share: p.load / total }))
    .sort((a, b) => b.load - a.load);
}

function layout(day: DayState, ms: readonly ExModel[]) {
  const records = ms.filter((m) => m.record);
  const shares = partShares(ms);
  const prH = records.length > 0 ? PR_HEAD_H + records.length * PR_ROW_H + 28 + GAP : 0;
  const partsH = shares.length > 0 ? PARTS_H + GAP : 0;
  const exH = ms.reduce((sum) => sum + EX_HEAD_H + BARS_H + 30 + GAP, 0);
  const height = HEAD_H + HERO_H + STATS_H + GAP + partsH + prH + exH + FOOTER_H;
  return { records, shares, height, day };
}

/** 画像の高さ(描く前に決める) */
export function shareImageHeight(day: DayState, catalog: Catalog): number {
  return layout(day, models(day, catalog)).height;
}

export function drawShareImage(canvas: HTMLCanvasElement, day: DayState, catalog: Catalog): void {
  const ms = models(day, catalog);
  const { records, shares, height: H } = layout(day, ms);
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("画像を作れませんでした");
  ctx.textBaseline = "alphabetic";

  // 地: 黒に近い緑と、右上からのライムのにじみ
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(W - 80, 80, 0, W - 80, 80, 700);
  glow.addColorStop(0, "rgba(198, 244, 50, 0.22)");
  glow.addColorStop(1, "rgba(198, 244, 50, 0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, 800);

  // 見出し: 日付と、その月の何回目か
  ctx.fillStyle = C.text;
  font(ctx, 60, 800);
  ctx.fillText(dateTitle(day.date), PAD, 112);
  ctx.fillStyle = C.lime;
  font(ctx, 30, 700);
  const month = Number(day.date.slice(5, 7));
  ctx.fillText(day.monthCount > 0 ? `${month}月 ${day.monthCount}回目のトレーニング` : "筋トレ記録", PAD, 162);

  // いちばん大きく: 総負荷量
  let y = HEAD_H;
  ctx.fillStyle = C.muted;
  font(ctx, 32, 600);
  ctx.fillText("持ち上げた重さの合計", PAD, y + 40);
  const tons = (day.totals.load / 1000).toFixed(2);
  ctx.fillStyle = C.lime;
  font(ctx, 230, 900);
  ctx.fillText(tons, PAD - 8, y + 250);
  const numW = ctx.measureText(tons).width;
  ctx.fillStyle = C.text;
  font(ctx, 96, 800);
  ctx.fillText("t", PAD + numW + 16, y + 250);
  y += HERO_H;

  // 種目・セット・回数・時間
  const stats: [string, string][] = [
    [`${day.totals.exercises}`, "種目"],
    [`${day.totals.sets}`, "セット"],
    [`${day.totals.reps}`, "回"],
    [`${Math.round(day.totals.minutes)}`, "分"],
  ];
  const colW = (W - PAD * 2) / stats.length;
  stats.forEach(([value, unit], i) => {
    const x = PAD + i * colW;
    if (i > 0) {
      ctx.fillStyle = C.line;
      ctx.fillRect(x, y + 20, 2, 80);
    }
    const cx = x + (i > 0 ? 28 : 0);
    ctx.fillStyle = C.text;
    font(ctx, 64, 800);
    ctx.fillText(value, cx, y + 84);
    const vw = ctx.measureText(value).width;
    ctx.fillStyle = C.muted;
    font(ctx, 30, 600);
    ctx.fillText(unit, cx + vw + 8, y + 84);
  });
  y += STATS_H + GAP;

  // 部位の内訳
  if (shares.length > 0) {
    ctx.fillStyle = C.muted;
    font(ctx, 30, 600);
    ctx.fillText("部位の内訳(負荷量)", PAD, y + 34);
    const barY = y + 60;
    const barW = W - PAD * 2;
    ctx.save();
    roundRect(ctx, PAD, barY, barW, 44, 22);
    ctx.clip();
    let x = PAD;
    for (const p of shares) {
      const w = barW * p.share;
      ctx.fillStyle = PART_COLORS[p.major];
      ctx.fillRect(x, barY, w + 1, 44);
      x += w;
    }
    ctx.restore();
    // 凡例
    let lx = PAD;
    let ly = barY + 100;
    font(ctx, 32, 700);
    for (const p of shares) {
      const label = `${majorLabel(p.major)} ${Math.round(p.share * 100)}%`;
      const lw = ctx.measureText(label).width + 30 + 36;
      if (lx + lw > W - PAD) {
        lx = PAD;
        ly += 46;
      }
      ctx.fillStyle = PART_COLORS[p.major];
      ctx.beginPath();
      ctx.arc(lx + 11, ly - 11, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = C.text;
      ctx.fillText(label, lx + 30, ly);
      lx += lw;
    }
    y += PARTS_H + GAP;
  }

  // 自己ベスト更新
  if (records.length > 0) {
    const h = PR_HEAD_H + records.length * PR_ROW_H + 28;
    ctx.fillStyle = C.lime;
    roundRect(ctx, PAD, y, W - PAD * 2, h, 32);
    ctx.fill();
    ctx.fillStyle = C.ink;
    font(ctx, 40, 900);
    ctx.fillText(`🏆 自己ベスト更新 ${records.length}`, PAD + 36, y + 64);
    let ry = y + PR_HEAD_H;
    for (const m of records) {
      font(ctx, 34, 700);
      ctx.textAlign = "right";
      const gain = `+${one(m.best! - m.prior!)}kg`;
      font(ctx, 30, 800);
      const gw = ctx.measureText(gain).width;
      ctx.fillText(gain, W - PAD - 36, ry + 46);
      font(ctx, 34, 800);
      const rm = `1RM ${one(m.best!)} kg`;
      const rw = ctx.measureText(rm).width;
      ctx.fillText(rm, W - PAD - 36 - gw - 24, ry + 46);
      ctx.textAlign = "left";
      font(ctx, 34, 700);
      ctx.fillText(fit(ctx, m.name, W - PAD * 2 - 72 - gw - rw - 60), PAD + 36, ry + 46);
      ry += PR_ROW_H;
    }
    y += h + GAP;
  }

  // 種目ごと: セットの棒
  for (const m of ms) {
    const h = EX_HEAD_H + BARS_H + 30;
    ctx.fillStyle = C.card;
    roundRect(ctx, PAD, y, W - PAD * 2, h, 32);
    ctx.fill();
    const left = PAD + 36;
    const right = W - PAD - 36;

    // 見出し: 部位の点・名前、右にその日いちばんのセット
    const top = topText(m);
    font(ctx, 36, 800);
    const tw = ctx.measureText(top).width;
    ctx.textAlign = "right";
    ctx.fillStyle = C.lime;
    ctx.fillText(top, right, y + 62);
    ctx.textAlign = "left";
    ctx.fillStyle = m.color;
    ctx.beginPath();
    ctx.arc(left + 10, y + 50, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = C.text;
    font(ctx, 40, 800);
    ctx.fillText(fit(ctx, m.name, right - left - tw - 60), left + 32, y + 64);
    ctx.fillStyle = C.muted;
    font(ctx, 26, 600);
    const sub = [m.exercise ? partLabel(m.exercise.part) : null, m.record ? "🏆 自己ベスト" : null, m.load > 0 ? `${(m.load / 1000).toFixed(2)} t` : null]
      .filter(Boolean)
      .join("  ·  ");
    ctx.fillText(sub, left + 32, y + 104);

    // 棒
    // 高さは「その日のいちばん軽いセットの 6 割」を底にして、重さの差(ピラミッドなど)が見えるようにする
    const n = m.sets.length;
    const areaTop = y + EX_HEAD_H + 40;
    const areaH = BARS_H - 90;
    const base = areaTop + areaH;
    const slot = (right - left) / Math.max(n, 5);
    const barW = Math.min(96, slot * 0.7);
    const startX = left + (right - left - slot * n) / 2;
    const values = m.sets.map((s) => barValue(s, m.exercise));
    const max = Math.max(1, ...values);
    const floor = Math.min(...values) * 0.6;
    const best = topIndex(m);
    const labelSize = n > 10 ? 22 : 26;
    m.sets.forEach((s, i) => {
      const cx = startX + slot * i + slot / 2;
      const v = values[i]!;
      const bh = max - floor > 1e-9 ? Math.max(12, ((v - floor) / (max - floor)) * areaH) : areaH;
      const isBest = i === best;
      ctx.fillStyle = isBest ? C.lime : m.color;
      ctx.globalAlpha = isBest ? 1 : 0.6;
      roundRect(ctx, cx - barW / 2, base - bh, barW, bh, 12);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.textAlign = "center";
      ctx.fillStyle = isBest ? C.lime : C.text;
      font(ctx, labelSize, isBest ? 900 : 700);
      ctx.fillText(barTop(s, m.exercise), cx, base - bh - 12);
      if (m.exercise?.method !== "time") {
        ctx.fillStyle = isBest ? C.lime : C.muted;
        font(ctx, labelSize, isBest ? 900 : 600);
        ctx.fillText(`×${s.reps}`, cx, base + 38);
      }
      ctx.textAlign = "left";
    });
    y += h + GAP;
  }

  // 下
  ctx.fillStyle = C.lime;
  ctx.fillRect(W / 2 - 40, H - 74, 80, 4);
  ctx.fillStyle = C.muted;
  font(ctx, 26, 700);
  ctx.textAlign = "center";
  ctx.fillText("SABU6 · 筋トレ記録", W / 2, H - 30);
  ctx.textAlign = "left";
}

/** 画像を作って、PNG のファイルにする */
export async function shareImageFile(day: DayState, catalog: Catalog): Promise<File> {
  const canvas = document.createElement("canvas");
  drawShareImage(canvas, day, catalog);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("画像を作れませんでした");
  return new File([blob], `training-${day.date}.png`, { type: "image/png" });
}
