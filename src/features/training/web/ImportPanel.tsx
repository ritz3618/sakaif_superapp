/**
 * 過去の記録の取り込み(2026-12-16)。今のアプリ(筋トレMEMO)の記録を、Claude が作ったファイルから読み込む。
 * - ファイルを選ぶと、日数・セット数・期間を出す。「読み込む」で、何回かに分けて送る。
 * - 前に取り込んだ分は、消してから入れ直す(何回読み込んでも二重にならない)。手で入れた記録は消さない。
 * - 手で入れた記録がある日は、取り込まない。
 */
import { useState } from "react";
import type { Catalog } from "../shared/catalog";
import { importChunks, parseImportFile, type ParsedImport } from "../shared/import";
import type { ImportResult } from "../shared/types";

type ApiFetch = (path: string, init?: RequestInit) => Promise<Response>;

const num = (n: number) => n.toLocaleString("ja-JP");

export function ImportPanel({ apiFetch, catalog }: { apiFetch: ApiFetch; catalog: Catalog }) {
  const [parsed, setParsed] = useState<ParsedImport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const choose = async (file: File | undefined) => {
    setParsed(null);
    setError(null);
    setDone(null);
    if (!file) return;
    try {
      setParsed(parseImportFile(await file.text(), (id) => catalog.find(id) !== undefined));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const run = async () => {
    if (!parsed) return;
    const chunks = importChunks(parsed.days);
    let days = 0;
    let sets = 0;
    const skipped: string[] = [];
    try {
      setError(null);
      for (const [i, chunk] of chunks.entries()) {
        setProgress(`読み込み中… ${i + 1} / ${chunks.length}`);
        const r = await apiFetch("/import", { method: "POST", body: JSON.stringify({ reset: i === 0, days: chunk }) });
        const result = (await r.json()) as ImportResult;
        days += result.days;
        sets += result.sets;
        skipped.push(...result.skipped);
      }
      setDone(
        `${num(days)}日分・${num(sets)}セットを読み込みました。` +
          (skipped.length > 0 ? `手で入れた記録がある ${skipped.length}日(${skipped.join("、")})は、読み込んでいません。` : ""),
      );
      setParsed(null);
    } catch (e) {
      setError(`${e instanceof Error ? e.message : String(e)}(もう一度「読み込む」を押すと、最初から入れ直します)`);
    } finally {
      setProgress(null);
    }
  };

  return (
    <section className="panel">
      <h3 className="settings-group">過去の記録の取り込み</h3>
      <p className="note">
        今のアプリ(筋トレMEMO)の記録を、取り込み用のファイルから読み込みます。前に読み込んだ分は入れ直します。手で入れた記録は消しません。
      </p>
      <input type="file" accept="application/json,.json" onChange={(e) => void choose(e.target.files?.[0])} />
      {parsed && (
        <>
          <p className="training-import__summary">
            {parsed.from} 〜 {parsed.to}・{num(parsed.days.length)}日・{num(parsed.sets)}セット
          </p>
          {parsed.unknown.length > 0 ? (
            <p className="message message--error">一覧に無い種目があります: {parsed.unknown.join("、")}</p>
          ) : (
            <button type="button" className="training-addset" disabled={progress !== null} onClick={() => void run()}>
              読み込む
            </button>
          )}
        </>
      )}
      {progress && <p className="message">{progress}</p>}
      {done && <p className="message">{done}</p>}
      {error && <p className="message message--error">{error}</p>}
    </section>
  );
}
