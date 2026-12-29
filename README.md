# sakaif_superapp

家族用スーパーアプリ(複数の機能を1つに載せる Web アプリの器)。Cloudflare Workers + D1 で動く PWA。
最初の機能は「育児ログ」。ぴよログのデータフィードを5分おきに取得して D1 に保存し、経過時間・今日と昨日を過去1週間と比べた表・最近の体温など・今日と昨日の時間の帯の表示と、授乳・おむつ替え・フィード期限の通知を行う。
過去の記録は、ぴよログの「月ごとのテキスト」を画面から取り込める。保存した記録は CSV で書き出せる。
2つ目の機能は「さぶーる」(天気・気圧)。登録した地点の気圧の予報(Open-Meteo、気象庁のモデル)を1時間ごとに取得して、気圧の変化を判定してグラフに出し、
症状の記録・記録からの基準の集計・毎日の事前の通知を行う。
育児ログは、SwitchBot(Hub 2 など)の室温・湿度も5分おきに読み、画面に出す(基準の外なら注意、通知は初期値オフ)。値は共通データ(source "switchbot")に置き、ほかの機能からも使える。
SwitchBot の接続(トークンと呼び出し)は共通部分にあり、どの機能からも使える(トークンは「共通の設定」。`readSwitchBotCredentials(ctx.db)`)。

- 要件と決定事項: 引き継ぎメモ(Claude Docs)
- Cloudflare の準備と iPhone での確認: [docs/cloudflare-setup.md](docs/cloudflare-setup.md)

## 構成

```
src/
  worker.ts            Worker の入口(core と features を組み合わせるだけ)
  main.tsx             画面の入口(同上)
  core/                器。個別の機能を一切知らない
    shared/            サーバーと画面の両方で使う型(機能の宣言 defineFeature など)
    server/            ログイン、PWA、通知(Web Push)、定期実行、D1 マイグレーション
      timer/           予約した通知(Durable Objects のアラームで、指定した時刻に送る。1人に1つ)
      feature-api.ts   機能のサーバー側が使ってよい唯一の入口
    web/               ホーム、共通ヘッダー、設定画面、通知の登録
      feature-api.ts   機能の画面側が使ってよい唯一の入口
  features/
    registry*.ts       機能のフォルダを自動で集める
    piyolog/           育児ログ。feature.ts(宣言)/ server.ts / web.tsx / migrations/*.sql
    weather/           さぶーる(天気・気圧。取得部分は server/provider.ts の形で差し替えられる)
    meal/              食事記録(β版。カロミル風。食品は家族で共有、食べた記録・目標は記録する人ごと。食品成分表と Kalori で探せる。マイメニュー・レシピ・メニューグループ・家族へのコピー・バーコード(家族の食品に無ければ Open Food Facts)・家族の分をまとめて記録・体重とグラフ・プロモード。Access の外の口 /api/open/meal/ で、体重のショートカットと Claude のコネクタ(写真登録)を受ける)
    stock/             ストック管理(外部のWebアプリを開くカード。行き先を押した人の設定から組み立てる)
    training/          筋トレ記録(段階1の途中。記録は人ごと。カレンダーと負荷量・その日・種目の選択・セットの入力。休憩の終わりは「音と通知」か「時計のタイマー(ショートカット)」を本人が選ぶ)
    kaden/             さぶリモ(家電リモコン。SwitchBot と Nature Remo。部屋ごとに家電を並べ、1台ずつでも、部屋を選んでまとめてでも操作する。部屋と割り当ては設定で直す)
    dummy/             ダミー1〜3(ホームのカードを9枚にするための仮の機能)
src/core/server/widget/scriptable-widget.js   iPhone のウィジェット(Scriptable)の本体。/api/widget/script.js で配信する
public/sw.js           Service Worker(通知の受信、タップしたときの画面遷移)
test/                  単体テストと、境界ルールの検査
```

## 新しい機能の足し方

1. `src/features/<フォルダ名>/feature.ts` に、`defineFeature({ id, name, kind, color, order })` を書く。これだけでホームに並ぶ。
2. 必要なら `server.ts`(`defineFeatureServer`)、`web.tsx`(画面)、`migrations/0001_*.sql` を足す。
   - 設定: `feature.ts` の `settings` に項目を宣言すると、設定画面に自動で出る。
     種類は `boolean` / `minutes` / `timeRanges` / `time`(毎日の時刻) / `date` / `text` / `number`(単位付き) / `select`(選択肢) /
     `secret`(秘密の値は画面に表示されない)。`resettable: true` の項目がある group には「初期値に戻す」が付く。
     保存先は `scope: "shared"`(夫婦共通)か `"user"`(ユーザーごと)。サーバー側では `ctx.settings.get(key, userId?)` で読む
     (いくつも読むときは `ctx.settings.getMany(keys, userId?)` で1回の問い合わせにまとめる)。
     宣言だけでは表せない設定(一覧の編集など)は、web.tsx で `SettingsPanel` を書き出すと、機能の設定画面の下に出る。
     機能の設定は、その機能の設定画面(`/<機能ID>/settings/`。機能の画面の右上の「設定」から開く)に出る。
     アプリ全体の設定画面には、共通の設定と、各機能の設定画面へのリンクが並ぶ。`group` を付けると、小見出しで分かれる。
     機能の画面の中の `/settings/` は共通部分が使うので、機能は自分の画面に使わない。
   - 通知: `feature.ts` の `notifications` に種類を宣言し、定期実行の中で `ctx.notify({ type, to, dedupeKey, values, url })` を呼ぶ。
     オン/オフ、通知を避ける時間帯(明けたときに送る)、重複防止(`dedupeKey` が同じなら1回だけ)、履歴、ホームの通知の一覧は共通部分が処理する。
   - 通知の文面: 全機能の通知の本文は、キャラクター「さぶろー」(一人称「ﾎﾞｸ」)の口調にそろえる(タイトルは短い事実のまま)。
     文面の型を `src/features/<フォルダ>/messages.ts` に `defineMessages({ <type>: { title, bodies: [10パターン] } })` で書き、
     server.ts の `defineFeatureServer({ messages })` でつなぐ。`ctx.notify` には `values`(`{経過}` などの差し込む値)を渡す。
     本文は送るたびにランダムに選ばれ、同じ種類の直前のパターンは避ける。値が空でその値だけの行は消える。
     型が無い種類や、型の言い回しが合わない特別な場合は、`title` と `body` をそのまま渡す。
     決まり(10パターン・赤ちゃんとハートの絵文字を使わない・夫婦の名前を入れない・深刻な通知は1行目に「何が起きて、何をすればよいか」)は、
     引き継ぎメモのタブ「通知の文面」を正とし、文面はそこでユーザーの確認を受けてから入れる。値の名前の間違いは型チェックとテストで見つかる。
   - 画面の上のボタン: `headerLink: { label, url, icon? }` で、機能の画面の共通ヘッダーに外部のアプリを開くボタンが出る
     (記録を入力するアプリなど。アプリ側が登録したリンクなら、iPhone ではそのアプリが立ち上がる)。
     ボタンのアイコンは、設定の「アイコン」で画像を登録でき(リポジトリには置かない)、無ければ icon、それも無ければ文字を出す。
   - iPhone のウィジェット(Scriptable): `feature.ts` の `widget: { items: [{ key, label, order }], charts: [{ key, label }] }` で載せる項目とグラフを宣言し、
     server.ts の `widget(ctx, now)` で値を返す(`core/shared/widget` の形)。共通部分が全機能の値を集め、Access の外の口 `/api/widget/data` で返す
     (人ごとの合言葉で守る)。項目は全機能を通して `order` の順に並び、ロック画面は上から3つ、ホーム画面の中サイズは4つ。
     経過時間は前回の時刻(`since`)を返し、iPhone 側で数える。目立たせ方が変わる時刻(`warnFrom`、小サイズで大きく出す `focusFrom`)も返す。
     基準の外のときだけ出す短い文は `alerts`、さぶろーの一言の候補は `lines`。返す値は最小限にする(名前や細かい記録は返さない)。
     Scriptable の本体は `src/core/server/widget/scriptable-widget.js`(main に入ると、iPhone では何もせずに反映される)。
   - 画面に置く画像: `images: [{ id, label }]` で、設定の「アイコン」に並び、好きな画像(180×180 の PNG)を登録できる。
     画面では `featureImageUrl(機能ID, id)` で読む(登録が無ければ 404 なので、既定の表示に切り替える)。
     キャラクター「さぶろー」の画像は共通部分が持つ(設定の「アイコン」の「キャラクター」。ホームの通知ボタンに使う)。
     機能の画面に置くときは `core/shared/app` の `characterImageUrl()` で読む。
   - ホーム画面に追加: 内部の機能は、何も書かなくても単体でホーム画面に追加できる(機能ごとの manifest。`shortName` が名前になる)。
     機能の設定画面のいちばん下に「この機能をホーム画面に追加」が自動で付き、押すと機能のトップの上に手順を出す
     (`core/shared/add-to-home`。iPhone の Safari には、ページの側から追加を出す仕組みが無いため、案内だけ)。
   - 外部のアプリ: `kind: "external"` と `url` で、ホームに外部のアプリを開くカードが並ぶ(同じ画面のまま移る)。
     人ごとに違う URL や、設定の秘密の値を含む URL は、server.ts の `openUrl(ctx)` でその場で組み立てる
     (共通部分の /api/core/open/<機能ID> が、組み立てた URL へ移動させる。null なら設定画面を開く)。
   - 定期実行: `scheduled.run` が例外を投げると失敗として数え、続けて失敗したら全員にエラー通知を送る(各自オフにできる)。
     `throw new JobError({ 内容: "〇〇の取得", 対処: "設定画面で〇〇を確かめてね" }, 詳しい理由)` で、エラー通知の文面の
     {内容} と {対処} を渡せる(詳しい理由は通知には入れず、設定の「状態」に出る)。
   - 共通データ: ほかの機能と使い回したい記録(育児の記録、温湿度など)は、`feature.ts` の `dataSources` に出どころを宣言し、
     `ctx.data.applySnapshot(...)`(ある期間の全件を反映)や `ctx.data.upsert(...)`(追記)で、共通の表 `core_records` に書く。
     読み出しは、どの機能からも `ctx.data.query(source, ...)` / `ctx.data.latest(...)` / `ctx.data.aggregate(...)`(件数・最小・最大・平均を
     データベースの中で計算)でできる。書けるのは宣言した機能だけ。古い細かい記録をまとめ直したあとは `ctx.data.purge(...)` で消せる。
   - 見た目: 画面は `core/web/feature-api` の共通部品(`Panel`、`Stat`、`StatGrid`、`BigValue`、`Trend`、`Note`、`Button`、
     `CompareTable`(比べる表)、`PaceBar`(1日の中での進み具合の棒)、`Timeline`(時間の帯)、`FileButton`、
     `BarChart` / `LineChart`(グラフ。1つのグラフに1つの値、縦軸は1本))で作る。注意を引きたいときは `tone="warn"`。
     機能ごとの調整は、その機能の CSS に、クラス名「<フォルダ名>-」か `[data-feature="<機能ID>"]` の中でだけ書く。
     共通の値(`--radius-lg`、`--font-xl` など)も、`[data-feature="<機能ID>"]` の中で上書きできる。機能の色は `var(--feature-color)`。
3. 守ること(`npm test` で自動検査):
   - 機能は、ほかの機能を読み込まない。core からは `core/shared/*` と `feature-api.ts` だけを使う。
   - core には、個別の機能の名前やIDを書かない(コメントも含む)。
   - 機能の CSS は、その機能の中だけに効く書き方にする(上の「見た目」)。
   - D1 のテーブル名は `<フォルダ名>_` で始める。共通部分は `core_`。
   - マイグレーションは追加のみ(適用済みのファイルは書き換えない)。Worker が起動時に自動で適用する。
   - D1 の読み取り行数(無料枠は1日500万行)。使うほど増える表を全件なめない(実行計画の検査。test/helpers/fake-d1.ts)。
     何度も呼ばれる処理(ウィジェット・ホーム・定期実行など)は、記録が増えても読み取り行数が増えないこと
     (ローカルの D1 で実測して検査。test/rows-read.test.ts。索引を使っていても全期間を集計すると増える)。

## 開発

```bash
npm install
cp .dev.vars.example .dev.vars   # ローカルではログインを省略する(localhost のみ有効)
npm run dev                      # http://localhost:5173
npm run check                    # 型チェック + テスト + ビルド
```

秘密情報(フィードURL、トークンなど)は、コードにもこのリポジトリにも書かない。Cloudflare のシークレット、または設定画面からの入力だけにする。
