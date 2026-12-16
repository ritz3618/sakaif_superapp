/**
 * その日のトレーニングを1枚の画像にする(共有用。2026-12-16 ユーザー依頼)。
 * 今のアプリ(筋トレMEMO)の共有画像を参考に、見せ方を変えた(Claude の判断)。
 * - 上の帯に日付、その下に合計(種目・セット・負荷量・時間)。
 * - 種目ごとに、部位・セット数・負荷量、その日の RM。前の自己ベストを超えた種目には「自己ベスト更新」。
 * - セットは 番号・重さ × 回数・推定1RM。その日の RM のセットは帯で目立たせる(「MAX RM」の文字を並べる代わり)。
 * - 回数の無いセット(やっていないセット)は薄く出す。
 * 画像は端末の中で作る(サーバーの負担なし)。色は明るい表示に固定する(LINE などで見やすいように)。
 */
import { setOneRm } from "../shared/calc";
import type { Catalog } from "../shared/catalog";
import { partLabel, type Exercise } from "../shared/exercises";
import type { DayState, TrainingSet } from "../shared/types";
import { dateLabel, kg, tons } from "./format";

const W = 1080;
const PAD = 44;
const FONT = '"Hiragino Sans", "Hiragino Kaku Gothic ProN", "Noto Sans JP", system-ui, sans-serif';
const C = {
  page: "#f2f5ea",
  card: "#ffffff",
  text: "#16200a",
  muted: "#6b7363",
  faint: "#b5bbad",
  line: "#e3e8d8",
  lime: "#c6f432",
  limeDeep: "#a6e01c",
  limeSoft: "#ecfbb8",
  ink: "#4d7c0f",
};

const HEADER_H = 200;
const STATS_H = 150;
const CARD_HEAD_H = 132;
const ROW_H = 60;
const CARD_PAD_BOTTOM = 26;
const GAP = 24;
const FOOTER_H = 96;

interface CardModel {
  exercise: Exercise | undefined;
  name: string;
  sets: TrainingSet[];
  rms: (number | null)[];
  best: number | null;
  record: boolean;
  load: number;
  doneSets: number;
}

function cards(day: DayState, catalog: Catalog): CardModel[] {
  return day.exercises.map(({ exerciseId, sets }) => {
    const exercise = catalog.find(exerciseId);
    const rms = sets.map((s) => (exercise ? setOneRm(exercise, s) : null));
    const values = rms.filter((v): v is number => v !== null);
    const best = values.length > 0 ? Math.max(...values) : null;
    const prior = day.bests[exerciseId];
    return {
      exercise,
      name: exercise?.name ?? exerciseId,
      sets,
      rms,
      best,
      // 前の記録があって、それを超えたときだけ(初めての種目は「更新」と言わない)
      record: best !== null && prior !== undefined && best > prior + 1e-9,
      load: sets.reduce((sum, s) => sum + (s.reps !== null ? (s.load ?? 0) : 0), 0),
      doneSets: sets.filter((s) => s.reps !== null).length,
    };
  });
}

const rmText = (v: number) => (Math.round(v * 10) / 10).toFixed(1);

function weightText(s: TrainingSet, e: Exercise | undefined): string {
  if (e?.method === "time") return "";
  if (e?.method === "bodyweight" || e?.method === "bodyweight_unilateral") return s.weight ? `自重+${kg(s.weight)} kg` : "自重";
  return s.weight === null ? "−" : `${kg(s.weight)} kg`;
}

function repsText(s: TrainingSet, e: Exercise | undefined): string {
  if (s.reps === null) return "−";
  return e?.method === "time" ? `${s.reps} 秒` : `${s.reps} 回`;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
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

/** 画像の高さ(描く前に決める) */
export function shareImageHeight(day: DayState): number {
  const body = day.exercises.reduce((sum, ex) => sum + CARD_HEAD_H + ex.sets.length * ROW_H + CARD_PAD_BOTTOM + GAP, 0);
  return HEADER_H + GAP + STATS_H + GAP + body + FOOTER_H;
}

export function drawShareImage(canvas: HTMLCanvasElement, day: DayState, catalog: Catalog): void {
  const models = cards(day, catalog);
  const H = shareImageHeight(day);
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("画像を作れませんでした");
  ctx.textBaseline = "alphabetic";

  ctx.fillStyle = C.page;
  ctx.fillRect(0, 0, W, H);

  // 上の帯
  const grad = ctx.createLinearGradient(0, 0, W, HEADER_H);
  grad.addColorStop(0, "#d6fa4a");
  grad.addColorStop(1, C.limeDeep);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, HEADER_H);
  ctx.fillStyle = C.text;
  font(ctx, 34, 700);
  ctx.globalAlpha = 0.65;
  ctx.fillText("筋トレ記録", PAD, 74);
  ctx.globalAlpha = 1;
  font(ctx, 78, 800);
  ctx.fillText(dateLabel(day.date, true), PAD, 160);

  // 合計
  let y = HEADER_H + GAP;
  const stats: [string, string][] = [
    ["種目", `${day.totals.exercises}`],
    ["セット", `${day.totals.sets}`],
    ["負荷量", tons(day.totals.load)],
    ["時間", `${Math.round(day.totals.minutes)}分`],
  ];
  const tileGap = 16;
  const tileW = (W - PAD * 2 - tileGap * (stats.length - 1)) / stats.length;
  stats.forEach(([label, value], i) => {
    const x = PAD + i * (tileW + tileGap);
    ctx.fillStyle = C.card;
    roundRect(ctx, x, y, tileW, STATS_H, 24);
    ctx.fill();
    ctx.textAlign = "center";
    ctx.fillStyle = C.muted;
    font(ctx, 28, 500);
    ctx.fillText(label, x + tileW / 2, y + 52);
    ctx.fillStyle = C.text;
    font(ctx, 50, 800);
    ctx.fillText(value, x + tileW / 2, y + 116);
    ctx.textAlign = "left";
  });
  y += STATS_H + GAP;

  // 種目ごと
  const left = PAD + 36;
  const right = W - PAD - 36;
  for (const m of models) {
    const h = CARD_HEAD_H + m.sets.length * ROW_H + CARD_PAD_BOTTOM;
    ctx.fillStyle = C.card;
    roundRect(ctx, PAD, y, W - PAD * 2, h, 28);
    ctx.fill();
    // 左のライムの線
    ctx.fillStyle = C.lime;
    roundRect(ctx, PAD, y, 12, h, 6);
    ctx.fill();

    // 見出し: 名前と RM
    let rmWidth = 0;
    if (m.best !== null) {
      font(ctx, 40, 800);
      ctx.textAlign = "right";
      ctx.fillStyle = C.ink;
      const t = `RM ${rmText(m.best)} kg`;
      rmWidth = ctx.measureText(t).width;
      ctx.fillText(t, right, y + 64);
      ctx.textAlign = "left";
    }
    ctx.fillStyle = C.text;
    font(ctx, 44, 800);
    ctx.fillText(fit(ctx, m.name, right - left - rmWidth - 24), left, y + 64);

    // 2行目: 部位・セット・負荷量、自己ベスト更新
    font(ctx, 28, 500);
    ctx.fillStyle = C.muted;
    const sub = [m.exercise ? partLabel(m.exercise.part) : null, `${m.doneSets}セット`, m.exercise?.method !== "time" ? tons(m.load) : null]
      .filter(Boolean)
      .join(" · ");
    ctx.fillText(sub, left, y + 108);
    if (m.record) {
      font(ctx, 28, 800);
      const label = "🏆 自己ベスト更新";
      const bw = ctx.measureText(label).width + 32;
      ctx.fillStyle = C.lime;
      roundRect(ctx, right - bw, y + 78, bw, 44, 22);
      ctx.fill();
      ctx.fillStyle = C.text;
      ctx.fillText(label, right - bw + 16, y + 110);
    }

    // 区切り線
    ctx.fillStyle = C.line;
    ctx.fillRect(left, y + CARD_HEAD_H - 6, right - left, 2);

    // セット
    let ry = y + CARD_HEAD_H;
    m.sets.forEach((s, i) => {
      const rm = m.rms[i] ?? null;
      const isBest = rm !== null && m.best !== null && Math.abs(rm - m.best) < 1e-9;
      const done = s.reps !== null;
      if (isBest) {
        ctx.fillStyle = C.limeSoft;
        roundRect(ctx, left - 14, ry + 6, right - left + 28, ROW_H - 8, 14);
        ctx.fill();
      }
      const base = ry + 46;
      ctx.fillStyle = done ? C.muted : C.faint;
      font(ctx, 30, 600);
      ctx.textAlign = "right";
      ctx.fillText(`${i + 1}`, left + 40, base);
      ctx.fillStyle = done ? C.text : C.faint;
      font(ctx, 36, isBest ? 800 : 600);
      const w = weightText(s, m.exercise);
      if (w) {
        ctx.fillText(w, left + 330, base);
        font(ctx, 30, 500);
        ctx.fillStyle = done ? C.muted : C.faint;
        ctx.textAlign = "center";
        ctx.fillText("×", left + 372, base);
        ctx.textAlign = "right";
        ctx.fillStyle = done ? C.text : C.faint;
        font(ctx, 36, isBest ? 800 : 600);
      }
      ctx.fillText(repsText(s, m.exercise), left + 530, base);
      if (rm !== null) {
        font(ctx, 28, isBest ? 800 : 500);
        ctx.fillStyle = isBest ? C.ink : C.muted;
        ctx.fillText(`1RM ${rmText(rm)}`, right, base);
      }
      ctx.textAlign = "left";
      ry += ROW_H;
    });
    y += h + GAP;
  }

  // 下
  ctx.fillStyle = C.muted;
  font(ctx, 26, 600);
  ctx.textAlign = "center";
  ctx.fillText("SABU6 · 筋トレ記録", W / 2, H - 40);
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
