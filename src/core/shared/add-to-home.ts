/**
 * 機能をホーム画面に追加する案内(2026-12-12 ユーザー決定)。
 * 機能の設定画面の「この機能をホーム画面に追加」から、その機能のトップ(/<機能ID>/)に案内の印を付けて移り、
 * トップの上に手順を出す。iPhone の Safari には、ページの側から「ホーム画面に追加」を出す仕組みが無いため、手順の案内にとどめる。
 * 案内の印は、出したらすぐ URL から消す(追加したときの URL を、これまでと同じ /<機能ID>/ にするため)。
 */

/** 案内の印(URL の ?guide=home-screen) */
export const ADD_TO_HOME_PARAM = "guide";
export const ADD_TO_HOME_VALUE = "home-screen";

/** 機能のトップに、案内の印を付けたパス */
export function addToHomeGuidePath(featureId: string): string {
  return `/${featureId}/?${ADD_TO_HOME_PARAM}=${ADD_TO_HOME_VALUE}`;
}

/** URL の検索部分(location.search)に、案内の印があるか */
export function hasAddToHomeParam(search: string): boolean {
  return new URLSearchParams(search).get(ADD_TO_HOME_PARAM) === ADD_TO_HOME_VALUE;
}

/** 案内の印だけを消した検索部分("?" から。ほかに何も無ければ空文字) */
export function withoutAddToHomeParam(search: string): string {
  const params = new URLSearchParams(search);
  params.delete(ADD_TO_HOME_PARAM);
  const rest = params.toString();
  return rest ? `?${rest}` : "";
}

/**
 * 案内を出すか。ブラウザで開いているときは、印があれば出す(コピーしたアドレスを Safari で開いたときも出る)。
 * ホーム画面のアイコンから開いているときは、設定画面のボタンから来たときだけ出す
 * (ホーム画面のアイコンの起動 URL に印が残っていた場合でも、開くたびに出ないようにするため)。
 */
export function shouldShowAddToHomeGuide(standalone: boolean, openedFromSettings: boolean): boolean {
  return !standalone || openedFromSettings;
}
