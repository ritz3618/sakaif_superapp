/**
 * スーパーアプリ本体の表示名など。
 * 機能と同じ形で扱えるように、PWA(ホーム画面に追加)では ID "app" として扱う。
 */
export const APP_INFO = {
  id: "app",
  name: "SABU6",
  shortName: "SABU6",
  color: "#3D5A80",
} as const;

/**
 * キャラクターの画像のアイコンの ID。ホームの通知ボタンの画像で、機能の画面にも置ける(2026-12-01 ユーザー決定)。
 * 設定の「アイコン」から登録し、D1 に保存する(リポジトリには置かない)。機能の ID には「-」が使えないので重ならない。
 */
export const CHARACTER_ICON_ID = `${APP_INFO.id}-character`;

/** キャラクターの画像の URL(180×180 の PNG)。登録が無ければ 404 になるので、画面は自前の絵に切り替える */
export function characterImageUrl(): string {
  return `/pwa/${CHARACTER_ICON_ID}/icon-180.png?custom=1`;
}
