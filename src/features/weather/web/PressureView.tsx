/**
 * 気圧の画面(頭痛ーるの気圧グラフのレイアウトに準拠)。
 * 上の段に、選んだ時刻(初期値は今)の日付・時刻・気温・気圧・3時間の変化量。下に、グラフと症状のボタン。
 * 予報の表示は、1時間ごとの詳細が約3日(細かい予報のある範囲)、その先は7日目まで6時間ごとの傾向(10-8)。
 */
import { useMemo, useState } from "react";
import { formatChange, HOUR_MS, judgeHours, LEVEL_LABEL, sixHourBlocks, toBands } from "../shared/judge";
import { jstDayStart } from "../shared/summary";
import type { SymptomRecord, WeatherState } from "../shared/types";
import { dayOf, fixed1, hm, hourOf, weekday } from "./format";
import { PressureChart } from "./PressureChart";
import { SymptomButtons } from "./SymptomButtons";

type ApiFetch = (path: string, init?: RequestInit) => Promise<Response>;
type Mode = "today" | "tomorrow" | "dayafter" | "trend";

const DAY_MS = 24 * HOUR_MS;

export function PressureView({
  state,
  apiFetch,
  now,
  onActive,
}: {
  state: WeatherState;
  apiFetch: ApiFetch;
  now: number;
  onActive(active: SymptomRecord[]): void;
}) {
  const points = state.forecast?.points ?? [];
  const currentHour = Math.floor(now / HOUR_MS) * HOUR_MS;
  const [mode, setMode] = useState<Mode>("today");
  const [selected, setSelected] = useState<number | null>(null);
  const [scrollKey, setScrollKey] = useState(0);
  const judgements = useMemo(() => judgeHours(points, state.thresholds), [points, state.thresholds]);
  const byTime = useMemo(() => new Map(points.map((p) => [p.at, p])), [points]);
  const judgeByTime = useMemo(() => new Map(judgements.map((j) => [j.at, j])), [judgements]);

  const today = jstDayStart(now);
  const fine = points.filter((p) => p.resolution === "fine");
  const first = points[0]?.at ?? currentHour;
  const last = points[points.length - 1]?.at ?? currentHour;
  const fineEnd = fine.length ? fine[fine.length - 1]!.at : last;
  const trend = mode === "trend";
  const from = trend ? today + 3 * DAY_MS : Math.max(first, today - 6 * HOUR_MS);
  const to = trend ? Math.min(last, today + 7 * DAY_MS) : Math.max(from + HOUR_MS, Math.min(fineEnd, last));

  const bands = useMemo(() => {
    if (trend) return sixHourBlocks(judgements.filter((j) => j.at > from && j.at <= to + HOUR_MS));
    const finePoints = points.filter((p) => p.resolution === "fine");
    return toBands(
      judgements.filter((j) => byTime.get(j.at)?.resolution === "fine"),
      finePoints,
    );
  }, [trend, judgements, points, byTime, from, to]);

  const selectedAt = selected !== null && selected >= from && selected <= to ? selected : Math.min(Math.max(currentHour, from), to);
  const point = byTime.get(selectedAt);
  const judgement = judgeByTime.get(selectedAt);
  const selectedDay = dayOf(selectedAt);
  const scrollTarget =
    mode === "today" ? now : mode === "tomorrow" ? today + DAY_MS : mode === "dayafter" ? today + 2 * DAY_MS : from;

  const tabs: { mode: Mode; label: string; disabled?: boolean }[] = [
    { mode: "today", label: "今日" },
    { mode: "tomorrow", label: "明日", disabled: fineEnd < today + DAY_MS },
    { mode: "dayafter", label: "あさって", disabled: fineEnd < today + 2 * DAY_MS },
    { mode: "trend", label: "4日目〜 傾向", disabled: last < today + 3 * DAY_MS },
  ];

  const level = judgement?.level ?? "none";
  return (
    <>
      <div className="weather-now">
        <div className="weather-now__date">
          <span className="weather-now__year">{selectedDay.slice(0, 4)}</span>
          <span className="weather-now__day">
            {Number(selectedDay.slice(5, 7))}/{Number(selectedDay.slice(8, 10))}
            <small>({weekday(selectedDay)})</small>
          </span>
        </div>
        <div className="weather-now__hour">
          {hourOf(selectedAt)}
          <small>時</small>
        </div>
        <dl className="weather-now__values">
          <div className="weather-now__row weather-now__row--temp">
            <dt>気温</dt>
            <dd>{point?.temperature != null ? `${Math.round(point.temperature)}℃` : "—"}</dd>
          </div>
          <div className="weather-now__row weather-now__row--pressure">
            <dt>気圧</dt>
            <dd>{fixed1(point?.pressure)}hPa</dd>
          </div>
          <div className="weather-now__row weather-now__row--change">
            <dt>
              {String((hourOf(selectedAt) + 21) % 24).padStart(2, "0")}→{String(hourOf(selectedAt)).padStart(2, "0")}時
            </dt>
            <dd className={level === "none" ? undefined : `weather-text--${level}`}>
              {formatChange(judgement?.change3h ?? null)}
              {level !== "none" && <span className="weather-now__level">{LEVEL_LABEL[level]}</span>}
              {judgement?.low && <span className="weather-now__low">低</span>}
            </dd>
          </div>
        </dl>
      </div>

      <div className="weather-daytabs" role="tablist" aria-label="表示する日">
        {tabs.map((t) => (
          <button
            key={t.mode}
            type="button"
            role="tab"
            aria-selected={mode === t.mode}
            className={mode === t.mode ? "weather-daytab weather-daytab--on" : "weather-daytab"}
            disabled={t.disabled}
            onClick={() => {
              setMode(t.mode);
              setSelected(null);
              setScrollKey((k) => k + 1);
            }}
          >
            {t.label}
          </button>
        ))}
      </div>

      {points.length > 0 ? (
        <PressureChart
          key={trend ? "trend" : "detail"}
          points={points}
          bands={bands}
          from={from}
          to={to}
          hourWidth={trend ? 7 : 24}
          every={trend ? 6 : 3}
          now={now}
          selected={selectedAt}
          onSelect={setSelected}
          lowPressure={state.thresholds.lowPressure}
          scrollTarget={scrollTarget}
          scrollKey={scrollKey}
          plotHeight={trend ? 150 : 170}
        />
      ) : (
        <p className="weather-empty">{state.forecast ? "予報を読み込めていません。" : "地点を登録すると、気圧のグラフが出ます。"}</p>
      )}
      {trend && <p className="weather-note">4日目以降は粗い予報(約55km四方・6時間ごと)による6時間ごとの目安です。</p>}

      <SymptomButtons
        symptoms={state.symptoms}
        active={state.active}
        apiFetch={apiFetch}
        now={now}
        onActive={onActive}
        hasPlace={state.placeId !== null}
      />

      <div className="weather-footer">
        {state.forecast?.error && <p className="weather-error">予報の取得に失敗しました: {state.forecast.error}</p>}
        {state.forecast?.fetchedAt && <p>{hm(Date.parse(state.forecast.fetchedAt))} に取得した予報{state.usingLearned && "・記録からの基準で判定"}</p>}
        <p>気圧の判定は目安です。医療上の判断の代わりにはなりません。</p>
        <p>
          <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">
            Weather data by Open-Meteo.com
          </a>
          (気象庁のモデル)
        </p>
      </div>
    </>
  );
}
