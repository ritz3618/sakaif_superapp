/**
 * 音の再生で休憩の終わりを知らせる仕組み(2026-12-15)の、音のファイルを作る部分(開発者向けの試作と、機能の休憩のタイマーが使う)。
 * iPhone は、ページの JavaScript をバックグラウンドで止めるが、再生中の音(音楽・動画の音声)は流し続ける。
 * そこで「指定した秒数の無音 + 最後に鳴る音」を1つの音のファイルにして、押したときに再生する。
 * 再生が続く限り、ほかのアプリに移っても、画面を消しても、決まった時刻に音が鳴る(はず。実機で確かめる)。
 */

/** 標本化の周波数。電子音だけなので低くてよい(240秒で約1.9MB) */
export const AUDIO_TIMER_RATE = 8000;
/** 最後に鳴らす長さ(秒) */
export const AUDIO_TIMER_ALARM_SECONDS = 6;

/**
 * 「seconds 秒の無音 + 鳴る音(0.2秒鳴って0.2秒休むのをくり返す)」の WAV(8bit・1チャンネル)を作る。
 * 鳴る音の分だけ全体が長くなる。鳴り始めは、押してから seconds 秒後。
 */
export function buildTimerWav(seconds: number, rate = AUDIO_TIMER_RATE, alarmSeconds = AUDIO_TIMER_ALARM_SECONDS): Uint8Array<ArrayBuffer> {
  const silent = Math.round(seconds * rate);
  const alarm = Math.round(alarmSeconds * rate);
  const samples = silent + alarm;
  const bytes = new Uint8Array(44 + samples);
  const view = new DataView(bytes.buffer);
  const text = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) bytes[at + i] = s.charCodeAt(i);
  };
  text(0, "RIFF");
  view.setUint32(4, 36 + samples, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true); // fmt の長さ
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // 1チャンネル
  view.setUint32(24, rate, true);
  view.setUint32(28, rate, true); // 1秒あたりのバイト数
  view.setUint16(32, 1, true); // 1標本のバイト数
  view.setUint16(34, 8, true); // 8bit
  text(36, "data");
  view.setUint32(40, samples, true);
  bytes.fill(128, 44, 44 + silent); // 8bit の WAV は 128 が無音
  const pulse = Math.round(0.2 * rate);
  for (let i = 0; i < alarm; i++) {
    const on = Math.floor(i / pulse) % 2 === 0;
    // 1000Hz と 1500Hz を交互に(電子音のアラームに近い音)
    const freq = Math.floor(i / (pulse * 2)) % 2 === 0 ? 1000 : 1500;
    const v = on ? Math.sin((2 * Math.PI * freq * i) / rate) * 110 : 0;
    bytes[44 + silent + i] = Math.round(128 + v);
  }
  return bytes;
}

/** 時計のタイマーを始めるショートカットの名前(作り方は docs/cloudflare-setup.md「時計のタイマーの試作」) */
export const CLOCK_TIMER_SHORTCUT = "SABU6休憩";

/** iPhone のショートカットを動かして、時計のタイマーを始める URL。入力に秒数を渡す */
export function clockTimerUrl(seconds: number): string {
  return `shortcuts://run-shortcut?name=${encodeURIComponent(CLOCK_TIMER_SHORTCUT)}&input=text&text=${seconds}`;
}
