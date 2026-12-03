/**
 * 天気・気圧の機能で使う「同じ形」のデータ(サーバーと画面の両方で使う)。
 * 天気の API(いまは Open-Meteo)から受け取ったデータは、取得部分(server/provider)でこの形に直してから保存する。
 * 判定と画面は、この形だけを見る(API を差し替えても、ここから先は変わらない)。
 */

/** 天気の種類(API ごとの天気コードを、この種類に直す) */
export type WeatherKind = "clear" | "partly" | "cloudy" | "fog" | "rain" | "snow" | "thunder";

/**
 * 予報の細かさ。
 * fine: 1時間ごとに計算された予報(気象庁 MSM、約5km四方。約3日先まで)
 * coarse: 粗い予報を1時間に補間したもの(気象庁 GSM、約55km四方、6時間ごと。4日目以降の傾向に使う)
 */
export type Resolution = "fine" | "coarse";

/** 1時間ごとの値(時刻はその時間の始まり、UTC のミリ秒) */
export interface HourPoint {
  at: number;
  /** 海面気圧(hPa) */
  pressure: number | null;
  /** 気温(℃) */
  temperature: number | null;
  weather: WeatherKind | null;
  /** 1時間の降水量(mm) */
  precipitation: number | null;
  /** 湿度(%) */
  humidity: number | null;
  /** 昼(日の出〜日の入り)なら true */
  isDay: boolean | null;
  resolution: Resolution;
  /** 風速(m/s)。履歴(古い時間)には無いことがある */
  windSpeed?: number | null;
  /** 風が吹いてくる向き(度。0 = 北、90 = 東) */
  windDirection?: number | null;
  /** 降水確率(%)。気象庁のモデルには無いため、別のモデル(Open-Meteo の通常の予報)の値(12-03 ユーザー決定) */
  precipProbability?: number | null;
}

/** 気象庁が発表した週間予報の1日分(府県などの区域ごとの値) */
export interface JmaWeekDay {
  /** 日本時間の日付(YYYY-MM-DD) */
  day: string;
  /** 気象庁の天気コード(3桁) */
  weatherCode: string | null;
  /** 天気の文(例: 「晴時々曇」) */
  weatherText: string | null;
  /** 降水確率(%) */
  pop: number | null;
  /** 信頼度(A〜C) */
  reliability: string | null;
}

export interface JmaWeek {
  /** 区域の名前(例: 「埼玉県」) */
  areaName: string;
  /** 気象庁が発表した時刻(ISO) */
  reportAt: string;
  days: JmaWeekDay[];
}

/** 登録した地点(夫婦共通の一覧) */
export interface Place {
  id: number;
  name: string;
  latitude: number;
  longitude: number;
  /** 検索で見つけたときの住所など(表示用) */
  address: string | null;
}

/** 判定の段階 */
export type Level = "none" | "slight" | "moderate" | "severe" | "rise";

/** 判定の基準(hPa) */
export interface Thresholds {
  /** 3時間の下降: やや注意 */
  dropSlight: number;
  /** 3時間の下降: 注意 */
  dropModerate: number;
  /** 3時間の下降: 警戒 */
  dropSevere: number;
  /** 3時間の上昇: 上昇注意 */
  rise: number;
  /** 6時間の下降: 警戒に引き上げる */
  drop6hSevere: number;
  /** この値未満を「低い気圧」の印にする */
  lowPressure: number;
}

/** 1時間ごとの判定 */
export interface HourJudgement {
  at: number;
  /** 3時間前からの変化(hPa)。前の値が無いときは null */
  change3h: number | null;
  /** 6時間前からの変化(hPa) */
  change6h: number | null;
  level: Level;
  low: boolean;
}

/** 判定のある時間が続くまとまり(グラフの帯、通知、ホームのカードに使う)。段階は、その中でいちばん強いもの */
export interface Band {
  level: Exclude<Level, "none">;
  /** 始まりの時間(その時間の始まり、UTC ミリ秒) */
  from: number;
  /** 終わりの時間(この時刻を含まない) */
  to: number;
  /** まとまりの中で最も大きい3時間の変化(hPa、下降は負) */
  change: number;
  /** 粗い予報だけで判定したもの(目安) */
  rough: boolean;
}

export interface UserInfo {
  userId: number;
  name: string;
}

/** 症状のボタン(本人ごと) */
export interface Symptom {
  id: number;
  label: string;
}

/** 症状の記録 */
export interface SymptomRecord {
  id: number;
  userId: number;
  symptomId: number;
  /** 記録した時点のボタンの名前(ボタンを消したあとも表示できるように) */
  symptomLabel: string;
  /** 症状が始まった時刻(ISO)。「詳しく」で前にずらせる */
  startedAt: string;
  /** ボタンを押した時刻(ISO) */
  pressedAt: string;
  /** 最後に「まだ続いている」を押した時刻(押していなければ startedAt と同じ) */
  confirmedAt: string;
  /** 終わった時刻(ISO)。続いている間は null */
  endedAt: string | null;
  /** cured: 「治った」を押した / auto: 3時間たって自動で終わった / restarted: 「新しく始まった」で区切った */
  endReason: "cured" | "auto" | "restarted" | null;
  /** 1: 弱 2: 中 3: 強 */
  severity: number | null;
  medicine: boolean | null;
  placeId: number | null;
  placeName: string | null;
  /** 記録した時点の、選んでいた地点の気圧と変化量 */
  pressure: number | null;
  change3h: number | null;
  change6h: number | null;
}

/** 記録からの基準の候補 */
export interface LearningCandidate {
  /** drop3: 3時間の下降 / rise3: 3時間の上昇 / drop6: 6時間の下降 */
  kind: "drop3" | "rise3" | "drop6";
  /** 候補の値(hPa)。差がはっきりしなければ null */
  value: number | null;
  /** その値以上の変化があった時間の数と、そのうち症状が始まった回数 */
  exposedHours: number;
  exposedOnsets: number;
  /** その値に届かなかった時間の数と、そのうち症状が始まった回数 */
  otherHours: number;
  otherOnsets: number;
}

export interface LearningResult {
  symptomId: number;
  label: string;
  /** 気圧の値がそろっている記録の数 */
  records: number;
  /** 計算に要る記録の数 */
  required: number;
  candidates: LearningCandidate[];
}

/** 本人が反映した、記録からの基準 */
export interface LearnedThresholds {
  /** 3時間の下降(この値を「注意」にする) */
  drop: number | null;
  /** 3時間の上昇(上昇注意) */
  rise: number | null;
  /** どの症状の記録から出したか(表示用) */
  dropFrom: string | null;
  riseFrom: string | null;
}

/** GET /state の応答 */
export interface WeatherState {
  me: UserInfo;
  users: UserInfo[];
  places: Place[];
  /** 本人が選んでいる地点 */
  placeId: number | null;
  autoSwitch: boolean;
  /** 本人の判定に使う基準(記録からの基準を反映済み) */
  thresholds: Thresholds;
  /** 記録からの基準を使っているか */
  usingLearned: boolean;
  symptoms: Symptom[];
  /** 本人の、続いている症状 */
  active: SymptomRecord[];
  forecast: PlaceForecast | null;
  /** 選んでいる地点の、気象庁の週間予報(まだ取得していない・取得できないときは null) */
  jmaWeek: JmaWeek | null;
  /** 気象庁の週間予報を出せないときの理由(画面に出す) */
  jmaNote: string | null;
  /** サーバーの現在時刻(ISO) */
  now: string;
}

export interface PlaceForecast {
  placeId: number;
  /** 最後に予報を取得した時刻(ISO)。まだ取得していなければ null */
  fetchedAt: string | null;
  /** 最後の取得の失敗(成功したら null) */
  error: string | null;
  /** 過去(保存した値)から予報の終わりまでの1時間ごとの値 */
  points: HourPoint[];
}
