/**
 * 吹き出しの横のキャラクター。設定の「アイコン」の「キャラクター」で登録した画像(夫婦共通。通知ボタンと同じ)を出し、
 * 登録が無ければ、自前の絵(雲の顔)を出す。ほかのアプリのキャラクターは、リポジトリには置かない(公開のため)。
 */
import { useState } from "react";

function DefaultCharacter() {
  return (
    <svg className="weather-character__default" viewBox="0 0 64 64" role="img" aria-label="キャラクター">
      <path
        d="M 14 46 H 50 A 10 10 0 0 0 49 26.5 A 15 15 0 0 0 21 23 A 11 11 0 0 0 14 46 Z"
        className="weather-character__cloud"
      />
      <circle cx="27" cy="35" r="2.4" className="weather-character__eye" />
      <circle cx="39" cy="35" r="2.4" className="weather-character__eye" />
      <path d="M 29 40.5 Q 33 44 37 40.5" className="weather-character__mouth" />
      <circle cx="22.5" cy="40" r="2.6" className="weather-character__cheek" />
      <circle cx="43.5" cy="40" r="2.6" className="weather-character__cheek" />
    </svg>
  );
}

export function Character({ src }: { src: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="weather-character">
      {failed ? <DefaultCharacter /> : <img src={src} alt="キャラクター" width={64} height={64} onError={() => setFailed(true)} />}
    </span>
  );
}
