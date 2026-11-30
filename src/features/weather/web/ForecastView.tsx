/**
 * 天気の画面(Yahoo!天気のレイアウトに準拠。アイコン・ロゴ・画像は自前のものだけを使う)。
 * - 今日・明日のカード(天気、降水量、最高・最低と前日差)
 * - 1時間ごとの帯(時刻・天気・気温・降水量)
 * - いまの天気(気温・気圧・湿度)
 * - 週間(7日目まで。天気・最高・最低・降水量)
 * 気象庁のモデルには降水確率と信頼度が無いため、降水は降水量(mm)で出し、信頼度は出さない(10-9)。
 */
import { useMemo } from "react";
import { HOUR_MS } from "../shared/judge";
import type { HourPoint, WeatherState } from "../shared/types";
import { dayWeatherLabel, summarizeDays, type DaySummary } from "../shared/weather-kind";
import { jstDayStart } from "../shared/summary";
import { DayWeatherIcon, WeatherIcon } from "./icons";
import { dateLabel, dayOf, fixed1, hourOf, weekdayIndex } from "./format";

const DAY_MS = 24 * HOUR_MS;

function Temp({ value, kind }: { value: number | null; kind: "max" | "min" }) {
  return <span className={`weather-temp weather-temp--${kind}`}>{value === null ? "—" : `${Math.round(value)}℃`}</span>;
}

function Diff({ value, base }: { value: number | null; base: number | null }) {
  if (value === null || base === null) return null;
  const d = Math.round(value) - Math.round(base);
  return <span className="weather-temp__diff">[{d > 0 ? `+${d}` : d === 0 ? "±0" : d}]</span>;
}

function rain(value: number | null): string {
  if (value === null) return "—";
  return value < 0.05 ? "0mm" : `${value < 10 ? value.toFixed(1) : Math.round(value)}mm`;
}

function DayCard({ title, day, prev }: { title: string; day: DaySummary | undefined; prev: DaySummary | undefined }) {
  return (
    <div className="weather-daycard">
      <p className="weather-daycard__title">
        {title} {day ? dateLabel(day.day) : ""}
      </p>
      <DayWeatherIcon day={day?.weather ?? null} size={64} />
      <p className="weather-daycard__label">
        {day?.weather ? dayWeatherLabel(day.weather) : "—"}
        <span className="weather-daycard__rain">☂ {rain(day?.precipitation ?? null)}</span>
      </p>
      <p className="weather-daycard__temps">
        <Temp value={day?.max ?? null} kind="max" />
        <Diff value={day?.max ?? null} base={prev?.max ?? null} />
        <Temp value={day?.min ?? null} kind="min" />
        <Diff value={day?.min ?? null} base={prev?.min ?? null} />
      </p>
    </div>
  );
}

function HourStrip({ points }: { points: readonly HourPoint[] }) {
  return (
    <div className="weather-hours">
      <div className="weather-hours__labels" aria-hidden="true">
        <span>時刻</span>
        <span />
        <span>気温</span>
        <span>降水</span>
      </div>
      <div className="weather-hours__scroll">
        {points.map((p, i) => {
          const h = hourOf(p.at);
          return (
            <div key={p.at} className={h === 0 && i > 0 ? "weather-hours__col weather-hours__col--day" : "weather-hours__col"}>
              <span className={i === 0 ? "weather-hours__time weather-hours__time--now" : "weather-hours__time"}>{h === 0 && i > 0 ? `${Number(dayOf(p.at).slice(8, 10))}日` : h}</span>
              <WeatherIcon kind={p.weather} night={p.isDay === false} size={30} />
              <span className="weather-hours__temp">{p.temperature === null ? "—" : `${Math.round(p.temperature)}℃`}</span>
              <span className="weather-hours__rain">{rain(p.precipitation)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function ForecastView({ state, now }: { state: WeatherState; now: number }) {
  const points = state.forecast?.points ?? [];
  const days = useMemo(() => summarizeDays(points), [points]);
  const today = jstDayStart(now);
  const dayKey = (offset: number) => dayOf(today + offset * DAY_MS + HOUR_MS);
  const find = (offset: number) => days.find((d) => d.day === dayKey(offset));
  const currentHour = Math.floor(now / HOUR_MS) * HOUR_MS;
  const current = points.find((p) => p.at === currentHour);
  const upcoming = points.filter((p) => p.at >= currentHour && p.at < currentHour + 25 * HOUR_MS);
  const week = [2, 3, 4, 5, 6].map((o) => find(o)).filter((d): d is DaySummary => d !== undefined);

  if (points.length === 0) {
    return <p className="weather-empty">{state.forecast ? "予報を読み込めていません。" : "地点を登録すると、天気が出ます。"}</p>;
  }
  return (
    <>
      <section className="weather-card weather-days">
        <DayCard title="今日" day={find(0)} prev={find(-1)} />
        <DayCard title="明日" day={find(1)} prev={find(0)} />
      </section>
      <section className="weather-card">
        <HourStrip points={upcoming} />
      </section>
      <section className="weather-card weather-current">
        <h2 className="weather-card__title">いまの天気</h2>
        <p className="weather-current__values">
          <span>
            気温 <strong>{fixed1(current?.temperature)}</strong>℃
          </span>
          <span>
            気圧 <strong>{fixed1(current?.pressure)}</strong>hPa
          </span>
          <span>
            湿度 <strong>{current?.humidity == null ? "—" : Math.round(current.humidity)}</strong>%
          </span>
        </p>
        <p className="weather-note">観測値ではなく、最新の予報のこの時間の値です。</p>
      </section>
      <section className="weather-card">
        <ul className="weather-week">
          {week.map((d) => {
            const wd = weekdayIndex(d.day);
            return (
              <li key={d.day} className="weather-week__row">
                <span className="weather-week__date">
                  {Number(d.day.slice(8, 10))}
                  <span className={wd === 0 ? "weather-week__wd weather-week__wd--sun" : wd === 6 ? "weather-week__wd weather-week__wd--sat" : "weather-week__wd"}>
                    ({["日", "月", "火", "水", "木", "金", "土"][wd]})
                  </span>
                </span>
                <DayWeatherIcon day={d.weather} size={30} />
                <Temp value={d.max} kind="max" />
                <Temp value={d.min} kind="min" />
                <span className="weather-week__rain">{rain(d.precipitation)}</span>
              </li>
            );
          })}
        </ul>
        <p className="weather-note">4日目以降は粗い予報(約55km四方)のため、目安です。</p>
      </section>
      <p className="weather-footer">
        <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">
          Weather data by Open-Meteo.com
        </a>
        (気象庁のモデル)
      </p>
    </>
  );
}
