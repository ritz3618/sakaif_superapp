/**
 * 休憩の終わりの知らせ(2026-12-16。知らせ方はユーザーが設定で選ぶ。2026-12-15 ユーザー決定)。
 *
 * 音と通知(audio):
 * - 「休憩の秒数の無音 + 最後に鳴る音」を1つの音として再生する。再生はバックグラウンドでも続くので、決まった時刻に鳴る。
 * - 同時に、サーバーに「秒数 + PUSH_GRACE_SECONDS 秒後」の通知を予約する。
 * - 音が最後まで流れて鳴り始めたら(再生位置が秒数に達したら)、予約を取り消す → 通知は届かない。
 * - 音楽などで再生が止められたら、取り消しが届かないので、通知が届く。
 * - iPhone が SABU6 の処理を止めていて取り消しが間に合わないと、音と通知の両方が届く(届かないよりよい。Claude の判断)。
 * - 再生を始められなかったとき(押した操作の外など)は、通知だけを秒数ちょうどに予約する。
 *
 * 時計のタイマー(shortcut):
 * - ショートカット「SABU6休憩」を URL で動かし、iPhone の時計のタイマーを始める。通知は予約しない。
 */
import { buildTimerWav, clockTimerUrl } from "../../../core/shared/audio-timer";
import type { RestAlert } from "../shared/types";

/** 音が鳴り始めてから取り消すまでの余裕(秒)。音が止められたときは、この分だけ遅れて通知が届く */
export const PUSH_GRACE_SECONDS = 2;

export type RestStatus =
  /** 音を流している(最後に鳴る) */
  | "playing"
  /** 音が止められた。通知が届く */
  | "interrupted"
  /** 通知だけ(音を流せなかった) */
  | "push"
  /** 時計のタイマー */
  | "clock";

export interface RestState {
  seconds: number;
  endsAt: number;
  status: RestStatus;
  exerciseName: string;
}

type ApiFetch = (path: string, init?: RequestInit) => Promise<Response>;

let current: (RestState & { audio?: HTMLAudioElement; url?: string; cancelled?: boolean }) | null = null;
const listeners = new Set<(state: RestState | null) => void>();

function publish() {
  const state = current ? { seconds: current.seconds, endsAt: current.endsAt, status: current.status, exerciseName: current.exerciseName } : null;
  for (const l of listeners) l(state);
}

export function subscribeRest(listener: (state: RestState | null) => void): () => void {
  listeners.add(listener);
  listener(current ? { ...current } : null);
  return () => listeners.delete(listener);
}

function releaseAudio() {
  if (!current?.audio) return;
  const { audio, url } = current;
  audio.onpause = null;
  audio.ontimeupdate = null;
  audio.onended = null;
  audio.pause();
  if (url) URL.revokeObjectURL(url);
  if ("mediaSession" in navigator) navigator.mediaSession.metadata = null;
}

function cancelPush(apiFetch: ApiFetch) {
  // 画面を離れる途中でも届くように keepalive にする
  void apiFetch("/rest", { method: "DELETE", keepalive: true }).catch(() => undefined);
}

export interface StartRestOptions {
  seconds: number;
  mode: RestAlert;
  exerciseName: string;
  exerciseId: string;
  date: string;
  apiFetch: ApiFetch;
}

/**
 * 休憩を始める。押した操作(タップ)の中で、ほかの処理を待たずに呼ぶこと
 * (iPhone は、操作の外で音の再生やショートカットの起動を許さない)。
 */
export function startRest({ seconds, mode, exerciseName, exerciseId, date, apiFetch }: StartRestOptions): void {
  releaseAudio();
  const schedule = (delaySeconds: number) =>
    apiFetch("/rest", { method: "POST", body: JSON.stringify({ seconds, delaySeconds, date, exerciseId }) }).catch(() => undefined);

  if (mode === "shortcut") {
    current = { seconds, endsAt: Date.now() + seconds * 1000, status: "clock", exerciseName };
    publish();
    cancelPush(apiFetch);
    window.location.href = clockTimerUrl(seconds);
    return;
  }

  // 音楽と同じ扱いにする(消音モードでも鳴り、バックグラウンドで続く。Safari 17 以降)
  const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
  if (session) session.type = "playback";
  const url = URL.createObjectURL(new Blob([buildTimerWav(seconds)], { type: "audio/wav" }));
  const audio = new Audio(url);
  const entry: NonNullable<typeof current> = { seconds, endsAt: Date.now() + seconds * 1000, status: "playing", exerciseName, audio, url };
  current = entry;
  audio.ontimeupdate = () => {
    // 鳴り始めたら、通知の予約を取り消す
    if (!entry.cancelled && audio.currentTime >= seconds) {
      entry.cancelled = true;
      cancelPush(apiFetch);
    }
  };
  audio.onpause = () => {
    if (current !== entry || audio.ended || entry.cancelled) return;
    entry.status = "interrupted";
    publish();
  };
  audio.onended = () => {
    if (current !== entry) return;
    releaseAudio();
    current = null;
    publish();
  };
  publish();
  audio
    .play()
    .then(() => {
      if ("mediaSession" in navigator) navigator.mediaSession.metadata = new MediaMetadata({ title: `休憩 ${seconds}秒`, artist: exerciseName, album: "SABU6" });
      void schedule(seconds + PUSH_GRACE_SECONDS);
    })
    .catch(() => {
      if (current !== entry) return;
      releaseAudio();
      entry.audio = undefined;
      entry.status = "push";
      publish();
      void schedule(seconds);
    });
}

/** 休憩を止める(音を止め、通知の予約を取り消す)。時計のタイマーは止められない */
export function stopRest(apiFetch: ApiFetch): void {
  if (!current) return;
  const wasClock = current.status === "clock";
  releaseAudio();
  current = null;
  publish();
  if (!wasClock) cancelPush(apiFetch);
}
