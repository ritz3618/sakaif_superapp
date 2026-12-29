import { defineFeature } from "../../core/shared/feature";

/**
 * さぶリモ(家電リモコン)。SwitchBot と Nature Remo の家電を1つの画面にまとめる(2026-12-29 ユーザー決定)。
 * 部屋ごとに家電を並べて操作する。部屋と家電の割り当ては、設定(web/SettingsPanel)で直せる。
 * ホームのカードは、ダミー4と入れ替えた。
 */
export default defineFeature({
  id: "kaden",
  name: "さぶリモ",
  kind: "internal",
  color: "#C2528B",
  order: 50,
  settings: [
    // SwitchBot のトークンは、ほかの機能でも使うので共通の設定にある
    {
      key: "natureToken",
      group: "Nature の接続",
      label: "Nature のトークン",
      description:
        "Nature Remo の家電を読み、操作するために使います(夫婦共通)。home.nature.global にログインして発行します。パスワードと同じ扱いで、保存後は画面に表示しません。チャットなどには貼らないでください。SwitchBot のトークンは、SABU6 の「設定」の「共通の設定」にあります。",
      scope: "shared",
      type: "secret",
    },
  ],
});
