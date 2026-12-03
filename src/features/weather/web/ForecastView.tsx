/**
 * 天気の画面(Yahoo!天気のレイアウトに準拠。アイコン・ロゴ・画像は自前のものだけを使う)。
 * - 今日・明日のカード(天気、降水確率、最高・最低と前日差)
 * - 1時間ごとの帯(Yahoo!天気と同じ見た目。2026-12-03 ユーザー決定)
 *   ふだんは時刻・天気・気温・降水確率。下の▼を押すと、降水量・湿度・風(向きの矢印、16方位、m)も出る
 * - いまの天気(気温・気圧・湿度)
 * - 週間: 天気・降水確率・信頼度は気象庁が発表した週間予報(府県ごと)。最高・最低・降水量・湿度は Open-Meteo
 *   (気象庁の週間予報が読めないときは、天気と降水確率も Open-Meteo の値にし、信頼度は出さない)
 * 降水確率は、1時間ごとの帯と今日・明日のカードは Open-Meteo の通常の予報の値(10% 単位。気象庁のモデルには無いため)。
 */
import { useMemo, useState } from "react";
import { HOUR_MS } from "../shared/judge";
import { jmaDayWeather } from "../shared/jma-telops";
import type { HourPoint, JmaWeekDay, WeatherState } from "../shared/types";
import { dayWeatherLabel, popBetween, roundPop, summarizeDays, windName, type DaySummary } from "../shared/weather-kind";
import { jstDayStart } from "../shared/summary";
import { DayWeatherIcon, WeatherIcon } from "./icons";
import { dateLabel, dayOf, fixed1, hm, hourOf, weekdayIndex } from "./format";

const DAY_MS = 24 * HOUR_MS;
const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];

function Temp({ value, kind }: { value: number | null; kind: "max" | "min" }) {
  return (
    <span className={`weather-temp weather-temp--${kind}`}>
      {value === null ? "—" : Math.round(value)}
      <small>℃</small>
    </span>
  );
}

function Diff({ value, base }: { value: number | null; base: number | null }) {
  if (value === null || base === null) return null;
  const d = Math.round(value) - Math.round(base);
  return <span className="weather-temp__diff">[{d > 0 ? `+${d}` : d === 0 ? "±0" : d}]</span>;
}

/** 降水確率(10% 単位)。値が無ければ — */
function Pop({ value }: { value: number | null }) {
  return (
    <span className="weather-pop">
      {value === null ? "—" : value}
      {value !== null && <small>%</small>}
    </span>
  );
}

/** 降水量(mm、整数)。Yahoo!天気と同じく 0.5mm 未満は 0 */
function rainMm(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  return String(Math.round(value));
}

/** しずくの印(降水確率の前に置く。自前の絵) */
function Drop() {
  return (
    <svg className="weather-drop" viewBox="0 0 12 16" aria-hidden="true">
      <path d="M 6 1 C 6 1 1 7.5 1 10.5 A 5 5 0 0 0 11 10.5 C 11 7.5 6 1 6 1 Z" />
    </svg>
  );
}

function DayCard({ title, day, prev, pop }: { title: string; day: DaySummary | undefined; prev: DaySummary | undefined; pop: number | null }) {
  return (
    <div className="weather-daycard">
      <p className="weather-daycard__title">
        {title} {day ? dateLabel(day.day) : ""}
      </p>
      <DayWeatherIcon day={day?.weather ?? null} size={64} />
      <p className="weather-daycard__label">
        {day?.weather ? dayWeatherLabel(day.weather) : "—"}
        <span className="weather-daycard__pop">
          <Drop />
          <Pop value={pop} />
        </span>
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

/** 風の矢印(風が吹いていく向きを指す。静穏は横線) */
function WindArrow({ direction, speed }: { direction: number | null | undefined; speed: number | null | undefined }) {
  if (speed === null || speed === undefined) return <span className="weather-wind__arrow" />;
  if (Math.round(speed) === 0 || direction === null || direction === undefined) {
    return (
      <svg className="weather-wind__arrow" viewBox="-10 -10 20 20" aria-hidden="true">
        <line x1="-6" y1="0" x2="6" y2="0" className="weather-wind__calm" />
      </svg>
    );
  }
  return (
    <svg className="weather-wind__arrow" viewBox="-10 -10 20 20" aria-hidden="true">
      <path d="M 0 -8 L 6 7 L 0 3 L -6 7 Z" transform={`rotate(${(direction + 180) % 360})`} className="weather-wind__shape" />
    </svg>
  );
}

/**
 * 1時間ごとの帯(Yahoo!天気と同じ見た目)。左の見出しは動かず、時刻の列だけが横に動く。
 * 2時間前から出し、過ぎた時間は薄くする。今の時刻には下に青い線を引く。
 */
function HourStrip({ points, now, fetchedAt }: { points: readonly HourPoint[]; now: number; fetchedAt: string | null }) {
  const [open, setOpen] = useState(false);
  const currentHour = Math.floor(now / HOUR_MS) * HOUR_MS;
  return (
    <div className={open ? "weather-hours weather-hours--open" : "weather-hours"}>
      <div className="weather-hours__table">
        <div className="weather-hours__labels" aria-hidden="true">
          <span className="weather-hours__cell--time">時刻</span>
          <span className="weather-hours__cell--icon" />
          <span className="weather-hours__cell--temp">気温</span>
          <span className="weather-hours__cell--pop">降水</span>
          {open && (
            <>
              {/* 「降水」の見出しが降水量の段まで続くので、降水量の見出しは置かない */}
              <span className="weather-hours__cell--hum">湿度</span>
              <span className="weather-hours__cell--wind">風</span>
            </>
          )}
        </div>
        <div className="weather-hours__scroll">
          {points.map((p) => {
            const h = hourOf(p.at);
            const past = p.at < currentHour;
            const cls = ["weather-hours__col", past && "weather-hours__col--past", p.at === currentHour && "weather-hours__col--now", h === 0 && "weather-hours__col--day"]
              .filter(Boolean)
              .join(" ");
            return (
              <div key={p.at} className={cls}>
                <span className="weather-hours__cell--time">{h === 0 ? `${Number(dayOf(p.at).slice(8, 10))}日` : h}</span>
                <span className="weather-hours__cell--icon">
                  <WeatherIcon kind={p.weather} night={p.isDay === false} size={30} />
                </span>
                <span className="weather-hours__cell--temp">
                  {p.temperature === null ? "—" : Math.round(p.temperature)}
                  <small>℃</small>
                </span>
                <span className="weather-hours__cell--pop">
                  <Pop value={roundPop(p.precipProbability)} />
                </span>
                {open && (
                  <>
                    <span className="weather-hours__cell--mm">
                      {rainMm(p.precipitation)}
                      <small>mm</small>
                    </span>
                    <span className="weather-hours__cell--hum">
                      {p.humidity === null ? "—" : Math.round(p.humidity)}
                      <small>%</small>
                    </span>
                    <span className="weather-hours__cell--wind">
                      <WindArrow direction={p.windDirection} speed={p.windSpeed} />
                      <span className="weather-wind__name">{windName(p.windDirection, p.windSpeed) ?? "—"}</span>
                      <span className="weather-wind__speed">
                        {p.windSpeed === null || p.windSpeed === undefined ? "—" : Math.round(p.windSpeed)}
                        <small>m</small>
                      </span>
                    </span>
                  </>
                )}
              </div>
            );
          })}
        </div>
      </div>
      <div className="weather-hours__foot">
        <button
          type="button"
          className="weather-hours__toggle"
          aria-expanded={open}
          aria-label={open ? "降水量・湿度・風を閉じる" : "降水量・湿度・風を開く"}
          onClick={() => setOpen(!open)}
        >
          <svg viewBox="0 0 16 10" aria-hidden="true">
            <path d={open ? "M 1 9 L 8 1 L 15 9 Z" : "M 1 1 L 8 9 L 15 1 Z"} />
          </svg>
        </button>
        {fetchedAt && <span className="weather-hours__issued">{hm(Date.parse(fetchedAt))}取得</span>}
      </div>
    </div>
  );
}

/** 週間の1日分(気象庁の値があればそれを使う) */
interface WeekRow {
  day: string;
  summary: DaySummary;
  jma: JmaWeekDay | null;
}

function WeekList({ rows, jmaName, jmaNote }: { rows: WeekRow[]; jmaName: string | null; jmaNote: string | null }) {
  return (
    <>
      <div className="weather-week__head" aria-hidden="true">
        <span />
        <span />
        <span>最高</span>
        <span>最低</span>
        <span>降水確率</span>
        <span>信頼度</span>
        <span>降水量</span>
        <span>湿度</span>
      </div>
      <ul className="weather-week">
        {rows.map(({ day, summary, jma }) => {
          const wd = weekdayIndex(day);
          const weather = (jma && jmaDayWeather(jma.weatherCode)) ?? summary.weather;
          const pop = jma ? jma.pop : roundPop(summary.popMax);
          return (
            <li key={day} className="weather-week__row">
              <span className="weather-week__date">
                {Number(day.slice(8, 10))}
                <span className={wd === 0 ? "weather-week__wd weather-week__wd--sun" : wd === 6 ? "weather-week__wd weather-week__wd--sat" : "weather-week__wd"}>
                  ({WEEKDAYS[wd]})
                </span>
              </span>
              <span title={jma?.weatherText ?? undefined}>
                <DayWeatherIcon day={weather} size={30} />
              </span>
              <Temp value={summary.max} kind="max" />
              <Temp value={summary.min} kind="min" />
              <Pop value={pop} />
              <span className="weather-week__rel">{jma?.reliability ? <span className="weather-rel">{jma.reliability}</span> : null}</span>
              <span className="weather-week__mm">
                {rainMm(summary.precipitation)}
                <small>mm</small>
              </span>
              <span className="weather-week__hum">
                {summary.humidityMean ?? "—"}
                <small>%</small>
              </span>
            </li>
          );
        })}
      </ul>
      {jmaName ? (
        <p className="weather-note">
          天気・降水確率・信頼度は
          <a href="https://www.jma.go.jp/bosai/forecast/" target="_blank" rel="noreferrer">
            気象庁ホームページ
          </a>
          の週間天気予報({jmaName})を加工して作成。最高・最低・降水量・湿度は地点の予報(4日目以降は目安)。
        </p>
      ) : (
        <p className="weather-note">
          気象庁の週間天気予報を読めていないため、地点の予報(Open-Meteo)の値を出しています。{jmaNote && `(${jmaNote})`}
        </p>
      )}
    </>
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
  // Yahoo!天気と同じく、2時間前から出す
  const strip = points.filter((p) => p.at >= currentHour - 2 * HOUR_MS && p.at < currentHour + 36 * HOUR_MS);
  const jma = state.jmaWeek;
  const week: WeekRow[] = [2, 3, 4, 5, 6]
    .map((o) => find(o))
    .filter((d): d is DaySummary => d !== undefined)
    .map((summary) => ({ day: summary.day, summary, jma: jma?.days.find((d) => d.day === summary.day) ?? null }));

  if (points.length === 0) {
    return <p className="weather-empty">{state.forecast ? "予報を読み込めていません。" : "地点を登録すると、天気が出ます。"}</p>;
  }
  return (
    <>
      <section className="weather-card weather-days">
        {/* 今日はこの先の時間、明日は1日の、いちばん高い降水確率 */}
        <DayCard title="今日" day={find(0)} prev={find(-1)} pop={popBetween(points, currentHour, today + DAY_MS)} />
        <DayCard title="明日" day={find(1)} prev={find(0)} pop={popBetween(points, today + DAY_MS, today + 2 * DAY_MS)} />
      </section>
      <section className="weather-card weather-card--hours">
        <HourStrip points={strip} now={now} fetchedAt={state.forecast?.fetchedAt ?? null} />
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
        <WeekList rows={week} jmaName={jma && week.some((r) => r.jma) ? jma.areaName : null} jmaNote={state.jmaNote ?? null} />
      </section>
      <p className="weather-footer">
        <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">
          Weather data by Open-Meteo.com
        </a>
        (気象庁のモデル。降水確率は Open-Meteo の通常の予報)
      </p>
    </>
  );
}
