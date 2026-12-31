/**
 * 種目の画面(今のアプリの「セットの入力」を引き継ぐ。2026-12-16)。
 * - 上に休憩のタイマー(60・90・120・240秒。初期の選択は種目の休憩の初期値)
 * - 前回の記録と「前回をコピー」(重さまで。回数は前回の値を薄く出す。メモの決定)
 * - セットの行: 重さ・回数・推定1RM・「休憩」ボタン。回数を入れたセットが実績
 * - 🏆 自己ベスト(最大の重さ・最大の回数・最大の推定1RM)
 * 「休憩」を押すと、回数を保存して、設定の知らせ方で休憩を始める(音と通知 / 時計のタイマー)。
 * 押した操作の中で音やショートカットを始める必要があるので、回数の入力だけでは始めない(Claude の判断)。
 * 2026-12-16: 種目の部位を、名前の下の部位を押して変えられるようにした(ユーザー決定。初期値は、いちばん効く下の部位)。
 * 2026-12-17(段階3・段階1の残り。見せ方は Claude の判断):
 * - 前回の記録の下に「今日の勝ち条件」(前回超え・自己ベスト更新)。満たしたら ✓
 * - 🏆 に RM の早見表(自己ベストの1RM から、何回なら何kg か)
 * - 休憩の秒数のボタンは設定で変えられる
 * - 一番下に推定1RM の推移のグラフ(段階4)
 * 2026-12-17(PR #90): 名前の下にタグ(グリップや足幅など)。その日のその種目に1つ。
 *   選ぶと、前回・勝ち条件・自己ベスト・推移が同じタグの記録だけになる(提案をユーザーが「進めて」で採用)
 * 2026-12-17(PR #91。段階7): 回数を入れたセットの下に RIR(限界まであと何回)の 0・1・2・3+ のボタン。押さなくてもよい。
 *   もう一度押すと消える。分析の「きついセット」に使う
 * 2026-12-18(PR #96。ユーザー依頼): 今のアプリと同じく、セットごとのメモ欄。セットの下の行に「アップ」「ドロップ」のボタン。
 *   アップとドロップはセット数に数えない。ドロップは直前のセットに付くので、少し右に寄せて番号を「↳」にする
 *   (最初のセットとアップの次はドロップにできない)。アップとドロップには RIR を出さない(Claude の判断)
 * 2026-12-18(PR #97。ユーザー依頼):
 * - 休憩の秒数の帯は、下へスクロールしても上(ヘッダーの下)に残す
 * - セットの × をやめ、左へ払うと「削除」が出る形に。最後まで払うと、そのまま消す(swipeDelete.ts)
 * - いちばん下に、過去の記録から出した推奨セット数(RecommendPanel)
 * 2026-12-18(PR #98。ユーザー依頼):
 * - 重さ・回数・メモの欄に、今のアプリと同じコピー(⤵。上のセットの値。最初のセットは前回の値)と ⊗(中身だけ消す)
 * - 「前回をコピー」はメモもそのまま記録に残す(重さはこれまでどおり入れ、回数は薄く出す)。回数が空のセットは、薄い回数での RM も薄く出す
 * - メインのセットは回数を入れると「あと0回」。あと何回のボタンはふだん出さず、右へ最後まで払うと出る
 * - タグの右に、種目ごとの共通のメモ(NoteEditor)
 * 2026-12-27(ユーザー依頼): 勝ち条件を新しく満たして画面を離れたら、その日の画面で祝福のポップアップ(celebrate.ts)
 * 2026-12-31(ユーザー依頼): 休憩のタイマーを画面の下に固定し、秒数のボタンを押すとすぐ始まる形に。セットごとの「休憩」ボタンはやめた
 */
import { useEffect, useRef, useState } from "react";
import { RECOMMEND_MARGIN_PCT, RECOMMEND_MIN_BLOCKS, RECOMMEND_MIN_PER_BUCKET, type SetsRecommendation } from "../shared/analysis";
import { estimate1RM, liftedWeight, topSet, weightForReps, winProgress, winTarget } from "../shared/calc";
import { partLabel, RECORD_METHODS, type Exercise } from "../shared/exercises";
import { canDrop, EXERCISE_NOTE_MAX, SET_KIND_LABEL, SET_KINDS, SET_MEMO_MAX, setLabels, type ExerciseState, type MaxRecord, type SetKind, type TrainingSet } from "../shared/types";
import { celebrationMessage, newlyWon, queueCelebration } from "./celebrate";
import { clock, dateLabel, kg } from "./format";
import { sendCatalogChange, useCatalog } from "./catalog";
import { PartSelect } from "./PartSelect";
import { startRest, stopRest, subscribeRest, type RestState } from "./rest-alert";
import { useSwipeDelete } from "./swipeDelete";
import { TrendChart } from "./TrendChart";

type ApiFetch = (path: string, init?: RequestInit) => Promise<Response>;

const parseNum = (text: string): number | null => {
  const t = text.trim();
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

function useNow(active: boolean): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const t = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(t);
  }, [active]);
  return now;
}

/**
 * 休憩のタイマー(2026-12-31 ユーザー依頼で、画面の下に固定し、秒数のボタンを押すとすぐ始まる形にした。
 * 前はセットごとの「休憩」ボタンで始めていた)。押した秒数は、このあとに回数を入れたセットの休憩の秒数として残す。
 */
function RestBar({
  exercise,
  buttons,
  seconds,
  onStart,
  apiFetch,
}: {
  exercise: Exercise;
  buttons: readonly number[];
  seconds: number;
  onStart(s: number): void;
  apiFetch: ApiFetch;
}) {
  const [rest, setRest] = useState<RestState | null>(null);
  useEffect(() => subscribeRest(setRest), []);
  const now = useNow(rest !== null);
  const left = rest ? Math.ceil((rest.endsAt - now) / 1000) : null;
  const active = rest !== null && left !== null && left > -10;
  const status =
    rest?.status === "interrupted"
      ? "音が止められました。通知でお知らせします"
      : rest?.status === "push"
        ? "通知でお知らせします"
        : rest?.status === "clock"
          ? "時計のタイマーでお知らせします"
          : null;
  return (
    <div className="training-restbar">
      <div className="training-restbar__buttons" role="group" aria-label="休憩を始める(秒)">
        {buttons.map((s, i) => (
          <button
            key={`${i}-${s}`}
            type="button"
            className={s === seconds ? "training-restbar__sec training-restbar__sec--on" : "training-restbar__sec button--secondary"}
            aria-label={`${s}秒の休憩を始める`}
            onClick={() => onStart(s)}
          >
            {s}
          </button>
        ))}
      </div>
      {active && rest && (
        <div className="training-restbar__state">
          <strong>{left! > 0 ? `あと ${clock(left!)}` : "休憩おわり"}</strong>
          {status && <span>{status}</span>}
          {rest.status !== "clock" && (
            <button type="button" className="button--secondary button--small" onClick={() => stopRest(apiFetch)}>
              止める
            </button>
          )}
        </div>
      )}
      {!active && <p className="training-restbar__hint">秒数を押すと休憩が始まります({exercise.restSeconds}秒が初期値)</p>}
    </div>
  );
}

type SetPatch = { weight?: number | null; reps?: number | null; rir?: number | null; kind?: SetKind | null; memo?: string | null };

/** 前回の同じ番号のセットの値(薄く出す)と、コピーのもと(上のセット。最初のセットは前回の値) */
interface FieldSources {
  hintWeight: number | null;
  hintReps: number | null;
  /** 上のセット(最初のセットは無い) */
  above: TrainingSet | null;
}

/**
 * 入力欄の左のコピー(⤵)と、欄の中の ⊗(中身だけ消す。欄は残す)。今のアプリと同じ形(PR #98。ユーザー依頼)。
 * コピーは上のセットの値を入れる。最初のセットは、薄く出している前回の値を入れる。
 */
function FieldTools({ name, onCopy, copyOk, onClear, hasValue, children }: { name: string; onCopy(): void; copyOk: boolean; onClear(): void; hasValue: boolean; children: React.ReactNode }) {
  return (
    <span className="training-field">
      <button type="button" className="training-field__copy" disabled={!copyOk} aria-label={`${name}をコピー`} onPointerDown={(e) => e.preventDefault()} onClick={onCopy}>
        ⤵
      </button>
      {children}
      <button
        type="button"
        className="training-field__clear"
        aria-label={`${name}を消す`}
        style={{ visibility: hasValue ? "visible" : "hidden" }}
        onPointerDown={(e) => e.preventDefault()}
        onClick={onClear}
      >
        ×
      </button>
    </span>
  );
}

function SetRow({
  set,
  label,
  dropOk,
  exercise,
  bodyKg,
  sources,
  onSave,
  onDelete,
  open,
  onOpen,
}: {
  set: TrainingSet;
  /** 番号の見出し(1, 2, …・UP・↳) */
  label: string;
  /** ドロップにできるか(直前にアップではないセットがある) */
  dropOk: boolean;
  exercise: Exercise;
  bodyKg: number | null;
  sources: FieldSources;
  onSave(id: number, patch: SetPatch): void;
  onDelete(id: number): void;
  /** 左へ払って「削除」が出ている */
  open: boolean;
  onOpen(open: boolean): void;
}) {
  const [weight, setWeight] = useState(set.weight === null ? "" : String(set.weight));
  const [reps, setReps] = useState(set.reps === null ? "" : String(set.reps));
  const [memo, setMemo] = useState(set.memo ?? "");
  /** あと何回のボタン(ふだんは出さない。右へ最後まで払うと出る。PR #98) */
  const [showRir, setShowRir] = useState(false);
  const editing = useRef(false);
  useEffect(() => {
    if (editing.current) return;
    setWeight(set.weight === null ? "" : String(set.weight));
    setReps(set.reps === null ? "" : String(set.reps));
    setMemo(set.memo ?? "");
  }, [set.weight, set.reps, set.memo]);

  const method = RECORD_METHODS[exercise.method];
  const bodyweight = exercise.method.startsWith("bodyweight");
  const time = exercise.method === "time";
  const done = set.reps !== null;
  const rirOk = done && set.kind === null && !time;
  const slide = useRef<HTMLDivElement>(null);
  useSwipeDelete(slide, {
    open,
    onOpen: () => onOpen(true),
    onClose: () => onOpen(false),
    onDelete: () => onDelete(set.id),
    onRight: rirOk ? () => setShowRir((v) => !v) : undefined,
  });

  const repsNum = parseNum(reps);
  const weightNum = parseNum(weight);
  // 回数が空なら、薄く出している前回の回数での RM を薄く出す(PR #98。ユーザー依頼)
  const rmReps = repsNum ?? sources.hintReps;
  const lifted = rmReps !== null ? liftedWeight({ method: exercise.method, weight: weightNum, reps: rmReps, bodyKg: set.bodyKg ?? bodyKg, bodyFactor: exercise.bodyFactor }) : null;
  const rm = lifted !== null && rmReps ? estimate1RM(lifted, rmReps) : null;
  const rmHint = repsNum === null;

  const copyWeight = sources.above ? sources.above.weight : sources.hintWeight;
  const copyReps = sources.above ? sources.above.reps : sources.hintReps;
  const copyMemo = sources.above?.memo ?? null;
  const saveWeight = (v: number | null) => {
    setWeight(v === null ? "" : String(v));
    if (v !== set.weight) onSave(set.id, { weight: v });
  };
  const saveReps = (v: number | null) => {
    setReps(v === null ? "" : String(v));
    if (v !== set.reps) onSave(set.id, { reps: v });
  };
  const saveMemo = (v: string | null) => {
    setMemo(v ?? "");
    if (v !== set.memo) onSave(set.id, { memo: v });
  };

  return (
    <li className={["training-set", done && "training-set--done", set.kind && `training-set--${set.kind}`].filter(Boolean).join(" ")}>
      <span className="training-set__rirhint" aria-hidden="true">
        あと何回
      </span>
      <button type="button" className="training-set__delete" tabIndex={open ? 0 : -1} aria-label={`${label}のセットを消す`} onClick={() => onDelete(set.id)}>
        削除
      </button>
      <div ref={slide} className="training-set__slide">
        <span className="training-set__no">{label}</span>
        {method.weightLabel ? (
          <FieldTools name={method.weightLabel} copyOk={copyWeight !== null && copyWeight !== undefined} onCopy={() => saveWeight(copyWeight ?? null)} hasValue={weight !== ""} onClear={() => saveWeight(null)}>
            <input
              className="training-field__input"
              inputMode="decimal"
              value={weight}
              placeholder={sources.hintWeight !== null ? String(sources.hintWeight) : bodyweight ? "自重" : "重さ"}
              aria-label={method.weightLabel}
              onFocus={() => (editing.current = true)}
              onChange={(e) => setWeight(e.target.value)}
              onBlur={() => {
                editing.current = false;
                saveWeight(parseNum(weight));
              }}
            />
            <span className="training-field__unit">kg</span>
          </FieldTools>
        ) : (
          <span />
        )}
        <FieldTools name={method.amountLabel} copyOk={copyReps !== null && copyReps !== undefined} onCopy={() => saveReps(copyReps ?? null)} hasValue={reps !== ""} onClear={() => saveReps(null)}>
          <input
            className="training-field__input"
            inputMode="numeric"
            value={reps}
            placeholder={sources.hintReps !== null ? String(sources.hintReps) : method.amountLabel}
            aria-label={method.amountLabel}
            onFocus={() => (editing.current = true)}
            onChange={(e) => setReps(e.target.value)}
            onBlur={() => {
              editing.current = false;
              saveReps(parseNum(reps));
            }}
          />
          <span className="training-field__unit">{time ? "秒" : "回"}</span>
        </FieldTools>
        <div className="training-set__extra">
          {SET_KINDS.map((k) => (
            <button
              key={k}
              type="button"
              className={set.kind === k ? "training-kind training-kind--on" : "training-kind"}
              aria-pressed={set.kind === k}
              disabled={k === "drop" && set.kind !== "drop" && !dropOk}
              onPointerDown={() => (editing.current = false)}
              onClick={() => onSave(set.id, { kind: set.kind === k ? null : k })}
            >
              {SET_KIND_LABEL[k]}
            </button>
          ))}
          <FieldTools name="メモ" copyOk={copyMemo !== null} onCopy={() => saveMemo(copyMemo)} hasValue={memo !== ""} onClear={() => saveMemo(null)}>
            <input
              className="training-field__input training-field__input--memo"
              value={memo}
              maxLength={SET_MEMO_MAX}
              placeholder="メモ"
              aria-label={`${label}のメモ`}
              enterKeyHint="done"
              onFocus={() => (editing.current = true)}
              onChange={(e) => setMemo(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
              onBlur={() => {
                editing.current = false;
                saveMemo(memo.trim() === "" ? null : memo.trim());
              }}
            />
          </FieldTools>
        </div>
        <span className={rmHint ? "training-set__rm training-set__rm--hint" : "training-set__rm"}>
          {rm ? `RM ${kg(Math.round(rm * 10) / 10)}` : ""}
          {rirOk && set.rir !== null && set.rir > 0 && !showRir && <small>あと{set.rir === 3 ? "3+" : set.rir}</small>}
        </span>
        {rirOk && showRir && (
          <div className="training-rir" role="group" aria-label={`${label}の、限界まであと何回`}>
            <span className="training-rir__label">あと何回?</span>
            {[0, 1, 2, 3].map((n) => (
              <button
                key={n}
                type="button"
                className={set.rir === n ? "training-rir__button training-rir__button--on" : "training-rir__button"}
                aria-pressed={set.rir === n}
                onClick={() => onSave(set.id, { rir: n })}
              >
                {n === 3 ? "3+" : n}
              </button>
            ))}
            <button type="button" className="training-rir__close" aria-label="あと何回を閉じる" onClick={() => setShowRir(false)}>
              閉じる
            </button>
          </div>
        )}
      </div>
    </li>
  );
}

/**
 * 推奨セット数(PR #97)。過去の記録の4週ごとの「1回あたりのセット数」と「次の4週の推定1RM の伸び」を比べ、
 * いつもより伸びたセット数があればそれを、無ければいつものセット数を出す(analysis.ts の recommendSets)。
 * 今日のセット数(アップ・ドロップを除く)も並べる。
 */
function RecommendPanel({ apiFetch, exerciseId, todaySets }: { apiFetch: ApiFetch; exerciseId: string; todaySets: number }) {
  const [rec, setRec] = useState<SetsRecommendation | null>(null);
  useEffect(() => {
    let alive = true;
    apiFetch(`/recommend/${exerciseId}`)
      .then((r) => r.json() as Promise<SetsRecommendation>)
      .then((v) => alive && setRec(v))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [apiFetch, exerciseId]);
  if (!rec || rec.sets === null) return null;
  const pct = (g: number) => `${g >= 0 ? "+" : ""}${g.toFixed(1)}%`;
  const best = rec.basis === "growth" ? rec.buckets.find((b) => b.sets === rec.sets) : undefined;
  return (
    <section className="training-recommend" aria-label="推奨セット数">
      <div className="training-recommend__head">
        <h3>推奨セット数</h3>
        <strong>
          {rec.sets}
          <small>セット</small>
        </strong>
        <span className="training-recommend__today">
          今日 {todaySets}/{rec.sets}
        </span>
      </div>
      <p className="training-recommend__why">
        {best
          ? `過去の4週ごとの記録で、1回に${rec.sets}セットだった時期が、いつも(${rec.usual}セット)より次の4週の推定1RM が伸びていました(平均 ${pct(best.growth)})。`
          : rec.basis === "close"
            ? `いつものセット数(直近8週の1回あたり)です。過去の記録では、ほかのセット数との伸びの差が小さく(${RECOMMEND_MARGIN_PCT}%未満)、変える理由がありません。`
            : `いつものセット数(直近8週の1回あたり)です。4週ごとの記録が${RECOMMEND_MIN_BLOCKS}回以上、2通り以上のセット数で${RECOMMEND_MIN_PER_BUCKET}回ずつ以上たまると、伸びたセット数と比べます。`}
        {rec.excludedCut > 0 && `減量期にかかる${rec.excludedCut}回は外しています。`}
      </p>
      {rec.buckets.length > 0 && (
        <table className="training-recommend__table">
          <thead>
            <tr>
              <th>1回のセット数</th>
              <th>4週の数</th>
              <th>次の4週の伸び*</th>
            </tr>
          </thead>
          <tbody>
            {rec.buckets.map((b) => (
              <tr key={b.sets} className={b.sets === rec.sets && rec.basis === "growth" ? "training-recommend__best" : undefined}>
                <td>{b.sets}セット</td>
                <td>{b.blocks}</td>
                <td>{pct(b.growth)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="training-recommend__note">
        * 伸びは続けるほど小さくなるので、時期による差をならした値です。アップとドロップは数えません。伸びは体調や食事にも左右されるので、目安です。
      </p>
    </section>
  );
}

function MaxPanel({ state, exercise }: { state: ExerciseState; exercise: Exercise }) {
  const { max } = state;
  const bodyweight = exercise.method.startsWith("bodyweight");
  const round = (v: number) => kg(Math.round(v * 10) / 10);
  const amount = (m: MaxRecord) => {
    const unit = exercise.method === "time" ? "秒" : "回";
    if (exercise.method === "time") return `${m.reps}${unit}`;
    if (!bodyweight) return `${round(m.weight)}kg × ${m.reps}${unit}`;
    const added = m.entered ? `自重+${kg(m.entered)}kg` : "自重";
    return `${added} × ${m.reps}${unit}${m.oneRm > 0 ? `(計 ${round(m.weight)}kg)` : ""}`;
  };
  const line = (label: string, m: MaxRecord | null) =>
    m ? (
      <p>
        <strong>{label}</strong> {dateLabel(m.date, true)}
        <br />
        {amount(m)}
        {m.oneRm > 0 && ` → 1RM ${round(m.oneRm)}kg`}
      </p>
    ) : null;
  if (!max.weight) return <p className="note">まだ記録がありません。</p>;
  return (
    <div className="training-max">
      {line("最大の重さ", max.weight)}
      {line("最大の回数", max.reps)}
      {line("最大の1RM", max.oneRm)}
      {max.oneRm && max.oneRm.oneRm > 0 && <RmTable oneRm={max.oneRm.oneRm} exercise={exercise} bodyKg={state.bodyKg} />}
      {bodyweight && <p className="note">自重の種目は、体重 × 係数({exercise.bodyFactor}) + 加重 で数えます。体重はサカミルの体重です。</p>}
    </div>
  );
}

const RM_TABLE_REPS = [1, 3, 5, 8, 10, 12];

/** RM の早見表(段階3)。自己ベストの1RM から、n 回できそうな重さ。自重の種目は、今の体重での加重で出す */
function RmTable({ oneRm, exercise, bodyKg }: { oneRm: number; exercise: Exercise; bodyKg: number | null }) {
  const bodyweight = exercise.method.startsWith("bodyweight");
  const body = bodyweight && bodyKg !== null ? bodyKg * (exercise.bodyFactor ?? 1) : null;
  if (bodyweight && body === null) return null;
  const cell = (reps: number) => {
    const total = weightForReps(oneRm, reps);
    if (body === null) return `${kg(Math.round(total * 2) / 2)}kg`;
    const added = total - body;
    return added <= 0 ? "自重" : `+${kg(Math.round(added * 2) / 2)}kg`;
  };
  return (
    <table className="training-rmtable">
      <caption>RM の早見表(1RM {kg(Math.round(oneRm * 10) / 10)}kg から)</caption>
      <tbody>
        <tr>
          {RM_TABLE_REPS.map((r) => (
            <th key={r} scope="col">
              {r}回
            </th>
          ))}
        </tr>
        <tr>
          {RM_TABLE_REPS.map((r) => (
            <td key={r}>{cell(r)}</td>
          ))}
        </tr>
      </tbody>
    </table>
  );
}

/** 勝ち条件と、今日のセットで満たしたか(前回の記録が無ければ null) */
function winStatus(state: ExerciseState, exercise: Exercise) {
  if (!state.last) return null;
  const target = winTarget(exercise, state.last.sets, state.prevBest);
  if (!target) return null;
  return { target, done: winProgress(exercise, state.sets, target) };
}

/**
 * 勝ち条件を新しく満たして画面を離れたら、祝福を預ける(2026-12-27。celebrate.ts)。
 * 開いたとき(タグを変えたら、そのタグで最初に読んだとき)の状態を基準にする。
 * 「その日」を押した操作で回数の保存が走っていたら、その返事を待ってから決める。
 */
function useWinCelebration(state: ExerciseState | null, exercise: Exercise | undefined, date: string) {
  const base = useRef(new Map<string, { last: boolean; best: boolean }>());
  const current = useRef<{ state: ExerciseState | null; exercise: Exercise | undefined }>({ state, exercise });
  const inflight = useRef<Promise<void>>(Promise.resolve());
  useEffect(() => {
    current.current = { state, exercise };
    if (!state || !exercise) return;
    const key = state.tag ?? "";
    if (!base.current.has(key)) base.current.set(key, winStatus(state, exercise)?.done ?? { last: false, best: false });
  }, [state, exercise]);
  useEffect(
    () => () => {
      void inflight.current.then(() => {
        const { state: s, exercise: ex } = current.current;
        if (!s || !ex) return;
        const win = winStatus(s, ex);
        const baseline = base.current.get(s.tag ?? "");
        if (!win || !baseline) return;
        const kind = newlyWon(baseline, win.done);
        const today = topSet(ex, s.sets);
        if (!kind || !today) return;
        queueCelebration({
          date,
          exerciseName: ex.name,
          method: ex.method,
          kind,
          last: win.done.last,
          best: win.done.best,
          today: { weight: today.weight, reps: today.reps, oneRm: today.oneRm },
          previous: { weight: win.target.top.weight, reps: win.target.top.reps },
          prevBest: win.target.best,
          message: celebrationMessage(kind, ex.name),
        });
      });
    },
    [date],
  );
  return {
    track: (p: Promise<void>) => {
      inflight.current = Promise.all([inflight.current, p]).then(() => undefined);
      return p;
    },
    latest: (next: ExerciseState) => {
      current.current = { ...current.current, state: next };
    },
  };
}

/** 今日の勝ち条件(段階3。メモの決定「前回 70.5kg×12 → 13回で更新」) */
function WinPanel({ state, exercise, today }: { state: ExerciseState; exercise: Exercise; today: string }) {
  const win = winStatus(state, exercise);
  if (!win) return null;
  const { target, done } = win;
  const time = exercise.method === "time";
  const bodyweight = exercise.method.startsWith("bodyweight");
  const weightText = (w: number | null) => (bodyweight ? (w ? `自重+${kg(w)}kg` : "自重") : `${kg(w ?? 0)}kg`);
  const unit = time ? "秒" : "回";
  const lastLine = time ? `${target.beatLastReps}秒` : `${weightText(target.top.weight)} × ${target.beatLastReps}回`;
  // 前回のいちばんが自己ベストだったときは、前回超え = 自己ベスト更新になる(同じ条件を2回出さない)
  const sameAsLast = target.beatBestReps !== null && target.beatBestReps === target.beatLastReps;
  const bestParts: string[] = [];
  if (target.best !== null && !time) {
    if (sameAsLast) bestParts.push("前回超えで更新");
    else if (target.beatBestReps !== null) bestParts.push(`${weightText(target.top.weight)} × ${target.beatBestReps}回`);
    if (target.beatBestWeight !== null && target.beatBestWeight !== target.top.weight) bestParts.push(`${kg(target.beatBestWeight)}kg × ${target.top.reps}回`);
  }
  return (
    <section className="training-win" aria-label="勝ち条件">
      {/* 前の日を開いたときは、その日の勝ち条件(その日より前の記録と比べる。2026-12-17) */}
      <h3>{state.date === today ? "今日" : `${Number(state.date.slice(5, 7))}月${Number(state.date.slice(8))}日`}の勝ち条件</h3>
      <p className={done.last ? "training-win__row training-win__row--done" : "training-win__row"}>
        <span className="training-win__label">前回超え</span>
        <strong>{lastLine}</strong>
        <span className="training-win__mark">{done.last ? "✓" : ""}</span>
      </p>
      {bestParts.length > 0 && (
        <p className={done.best ? "training-win__row training-win__row--done" : "training-win__row"}>
          <span className="training-win__label">自己ベスト</span>
          <strong>{bestParts.join(" か ")}</strong>
          <span className="training-win__mark">{done.best ? "🏆" : ""}</span>
        </p>
      )}
      {target.best !== null && !time && bestParts.length === 0 && (
        <p className="training-win__note">自己ベスト(1RM {kg(Math.round(target.best * 10) / 10)}kg)には、重さを上げると届きます。</p>
      )}
      <p className="training-win__note">
        前回のいちばん: {time ? `${target.top.reps}${unit}` : `${weightText(target.top.weight)} × ${target.top.reps}${unit}`}
      </p>
    </section>
  );
}

/** 種目の部位を変える(決まっている種目は部位の変更、本人が足した種目は種目そのものを直す) */
function PartEditor({ apiFetch, exercise, onDone }: { apiFetch: ApiFetch; exercise: Exercise; onDone(): void }) {
  const { catalog } = useCatalog(apiFetch);
  const [error, setError] = useState<string | null>(null);
  if (!catalog) return null;
  const change = async (part: string) => {
    try {
      setError(null);
      if (exercise.custom) await sendCatalogChange(apiFetch, `/exercises/${exercise.id}`, { method: "PATCH", body: JSON.stringify({ part }) });
      else await sendCatalogChange(apiFetch, `/parts/${exercise.id}`, { method: "PUT", body: JSON.stringify({ part }) });
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const initial = catalog.defaultPart(exercise.id);
  return (
    <div className="training-parteditor">
      <label>
        この種目の部位
        <PartSelect catalog={catalog} value={exercise.part} onChange={(part) => void change(part)} />
      </label>
      {initial && initial !== exercise.part && (
        <button type="button" className="button--secondary button--small" onClick={() => void change(initial)}>
          初期値({partLabel(initial)})に戻す
        </button>
      )}
      {error && <p className="message message--error">{error}</p>}
    </div>
  );
}

/** タグを選ぶ行。使ったタグのボタンと「なし」「＋ 新しいタグ」 */
function TagRow({ state, onTag, trailing }: { state: ExerciseState; onTag(tag: string | null): void; trailing?: React.ReactNode }) {
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState("");
  const tags = state.tag && !state.tags.includes(state.tag) ? [state.tag, ...state.tags] : state.tags;
  const submit = () => {
    const t = text.trim();
    if (t) onTag(t);
    setAdding(false);
    setText("");
  };
  return (
    <div className="training-tags" role="group" aria-label="タグ">
      <span className="training-tags__label">タグ</span>
      {(tags.length > 0 || state.tag) && (
        <button type="button" className={state.tag === null ? "training-tag training-tag--on" : "training-tag"} aria-pressed={state.tag === null} onClick={() => onTag(null)}>
          なし
        </button>
      )}
      {tags.map((t) => (
        <button key={t} type="button" className={state.tag === t ? "training-tag training-tag--on" : "training-tag"} aria-pressed={state.tag === t} onClick={() => onTag(t)}>
          {t}
        </button>
      ))}
      {adding ? (
        <form
          className="training-tags__new"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <input
            autoFocus
            value={text}
            maxLength={20}
            placeholder="例: パラレル"
            aria-label="新しいタグ"
            onChange={(e) => setText(e.target.value)}
            onBlur={() => !text.trim() && setAdding(false)}
          />
          <button type="submit" className="button--small">
            決定
          </button>
        </form>
      ) : (
        <button type="button" className="training-tag training-tag--add" onClick={() => setAdding(true)}>
          ＋ {tags.length > 0 ? "新しいタグ" : "タグを付ける"}
        </button>
      )}
      {trailing}
    </div>
  );
}

/**
 * 種目ごとの共通のメモ(PR #98。ユーザー依頼「場所はタグを追加の右側」)。日をまたいで同じメモが出る。
 * タグの行の右に、メモの中身(長ければ省略)か「＋ 種目のメモ」を出し、押すと下に書く欄が開く。
 */
function NoteButton({ note, open, onToggle }: { note: string | null; open: boolean; onToggle(): void }) {
  return (
    <button type="button" className={note ? "training-note training-note--has" : "training-note"} aria-expanded={open} onClick={onToggle}>
      {note ? `📝 ${note}` : "＋ 種目のメモ"}
    </button>
  );
}

function NoteEditor({ note, onSave, onClose }: { note: string | null; onSave(note: string | null): void; onClose(): void }) {
  const [text, setText] = useState(note ?? "");
  return (
    <div className="training-noteeditor">
      <textarea
        autoFocus
        rows={3}
        value={text}
        maxLength={EXERCISE_NOTE_MAX}
        placeholder="例: シートの高さ 4、グリップは小指側を強く"
        aria-label="種目のメモ"
        onChange={(e) => setText(e.target.value)}
      />
      <div className="training-noteeditor__actions">
        <span>この種目のどの日にも出ます</span>
        <button type="button" className="button--secondary button--small" onClick={onClose}>
          やめる
        </button>
        <button
          type="button"
          className="button--small"
          onClick={() => {
            const t = text.trim();
            onSave(t === "" ? null : t);
            onClose();
          }}
        >
          保存
        </button>
      </div>
    </div>
  );
}

export function ExerciseView({ apiFetch, date, today, exerciseId }: { apiFetch: ApiFetch; date: string; today: string; exerciseId: string }) {
  const { catalog, error: catalogError } = useCatalog(apiFetch);
  const exercise = catalog?.find(exerciseId);
  const [state, setState] = useState<ExerciseState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chosenSeconds, setSeconds] = useState<number | null>(null);
  const seconds = chosenSeconds ?? exercise?.restSeconds ?? 90;
  const [showMax, setShowMax] = useState(false);
  const [editPart, setEditPart] = useState(false);
  const [editNote, setEditNote] = useState(false);
  /** 左へ払って「削除」が出ているセット */
  const [openSet, setOpenSet] = useState<number | null>(null);

  const celebrate = useWinCelebration(state, exercise, date);

  useEffect(() => {
    let alive = true;
    apiFetch(`/exercise/${date}/${exerciseId}`)
      .then((r) => r.json() as Promise<ExerciseState>)
      .then((s) => alive && setState(s))
      .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [apiFetch, date, exerciseId]);

  if (!catalog) return catalogError ? <p className="message message--error">{catalogError}</p> : <p className="message">読み込み中…</p>;
  if (!exercise) return <p className="message message--error">その種目はありません。</p>;
  if (!state) return error ? <p className="message message--error">{error}</p> : <p className="message">読み込み中…</p>;

  const send = (path: string, init: RequestInit) =>
    celebrate.track(
      (async () => {
        try {
          setError(null);
          const r = await apiFetch(path, init);
          const next = (await r.json()) as ExerciseState;
          // 画面を離れたあとに返ってきた分も、祝福の判定に使う
          celebrate.latest(next);
          setState(next);
        } catch (e) {
          setError(e instanceof Error ? e.message : String(e));
        }
      })(),
    );
  // 回数を入れたら、選んでいる休憩の秒数(最後に押したタイマー。押していなければ種目の初期値)も残す(トレーニング時間の終わりに使う)
  const save = (id: number, patch: SetPatch & { restSeconds?: number | null }) =>
    void send(`/sets/${id}`, { method: "PATCH", body: JSON.stringify(patch.reps !== undefined && patch.reps !== null ? { restSeconds: seconds, ...patch } : patch) });
  const addSet = () => {
    const lastSet = state.sets.at(-1);
    void send("/sets", { method: "POST", body: JSON.stringify({ date, exerciseId, weight: lastSet?.weight ?? null, reps: null, tag: state.tag }) });
  };
  const setTag = (tag: string | null) => {
    if (tag === state.tag) return;
    void send("/tag", { method: "PUT", body: JSON.stringify({ date, exerciseId, tag }) });
  };
  const startTimer = (s: number) => {
    // 押した操作の中で始める(音・ショートカットは操作の外では始められない)
    setSeconds(s);
    startRest({ seconds: s, mode: state.restAlert, exerciseName: exercise.name, exerciseId, date, apiFetch });
  };
  const time = exercise.method === "time";
  const labels = setLabels(state.sets);
  const lastLabels = state.last ? setLabels(state.last.sets) : [];

  return (
    <div className="training-screen">
      <div className="training-exhead">
        <h2>
          {exercise.name}
          <small>
            <button type="button" className="training-exhead__part" aria-expanded={editPart} onClick={() => setEditPart((v) => !v)}>
              {partLabel(exercise.part)}
            </button>
            ・{RECORD_METHODS[exercise.method].label}
            {exercise.method.startsWith("bodyweight") && `・体重 ${state.bodyKg !== null ? `${kg(state.bodyKg)}kg` : "不明"}`}
          </small>
        </h2>
        <button type="button" className="training-exhead__max button--secondary" aria-expanded={showMax} onClick={() => setShowMax((v) => !v)}>
          🏆
        </button>
      </div>
      <TagRow state={state} onTag={setTag} trailing={<NoteButton note={state.note} open={editNote} onToggle={() => setEditNote((v) => !v)} />} />
      {editNote && (
        <NoteEditor
          note={state.note}
          onSave={(note) => void send("/note", { method: "PUT", body: JSON.stringify({ date, exerciseId, tag: state.tag, note }) })}
          onClose={() => setEditNote(false)}
        />
      )}
      {editPart && <PartEditor apiFetch={apiFetch} exercise={exercise} onDone={() => setEditPart(false)} />}
      {showMax && <MaxPanel state={state} exercise={exercise} />}
      {state.last && (
        <section className="training-last">
          <h3>
            前回 {dateLabel(state.last.date, true)}
            {state.tag && <span className="training-tag training-tag--mini">{state.tag}</span>}
          </h3>
          <ol>
            {state.last.sets.map((s, i) => (
              <li key={s.id} className={s.kind ? `training-last__set--${s.kind}` : undefined}>
                <span className="training-last__no">{lastLabels[i]}</span>
                {time ? `${s.reps}秒` : `${s.weight === null ? "自重" : `${kg(s.weight)}kg`} × ${s.reps}`}
                {s.memo && <small className="training-last__memo">{s.memo}</small>}
              </li>
            ))}
          </ol>
          {state.sets.length === 0 && (
            <button type="button" className="button--small" onClick={() => void send("/copy", { method: "POST", body: JSON.stringify({ date, exerciseId, tag: state.tag }) })}>
              前回をコピー
            </button>
          )}
        </section>
      )}
      <WinPanel state={state} exercise={exercise} today={today} />
      {error && <p className="message message--error">{error}</p>}
      <ul className="training-sets">
        {state.sets.map((s, i) => (
          <SetRow
            key={s.id}
            set={s}
            label={labels[i]!}
            dropOk={canDrop(state.sets, i)}
            exercise={exercise}
            bodyKg={state.bodyKg}
            sources={{
              // 前回の同じ順番のセットの値を薄く出す(セットを消すと番号が飛ぶので、順番でそろえる)
              hintWeight: state.last?.sets[i]?.weight ?? null,
              hintReps: state.last?.sets[i]?.reps ?? null,
              above: i > 0 ? state.sets[i - 1]! : null,
            }}
            onSave={save}
            onDelete={(id) => {
              setOpenSet(null);
              void send(`/sets/${id}`, { method: "DELETE" });
            }}
            open={openSet === s.id}
            onOpen={(v) => setOpenSet((cur) => (v ? s.id : cur === s.id ? null : cur))}
          />
        ))}
      </ul>
      <button type="button" className="training-addset" onClick={addSet}>
        ＋ セットを追加
      </button>
      <TrendChart points={state.trend} date={date} />
      <RecommendPanel apiFetch={apiFetch} exerciseId={exerciseId} todaySets={state.sets.filter((x) => x.reps !== null && x.kind === null).length} />
      {/* 下に固定したタイマーの分だけ空ける(いちばん下まで読めるように) */}
      <div className="training-restbar-space" aria-hidden="true" />
      <RestBar exercise={exercise} buttons={state.timerButtons} seconds={seconds} onStart={startTimer} apiFetch={apiFetch} />
    </div>
  );
}
