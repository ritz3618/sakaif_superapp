/** さぶリモの画面(手順1: 2社の家電の一覧を読むだけ。操作は付けていない)。 */
import { useState } from "react";
import { ApiError, Button, Link, Note, Panel, type FeatureScreenProps } from "../../core/web/feature-api";
import { jstTime } from "../../core/shared/time";
import type { KadenItem, KadenList, ProviderResult } from "./shared/types";
import "./kaden.css";

function ItemRow({ item }: { item: KadenItem }) {
  return (
    <li>
      <strong>{item.name}</strong>
      <span className="note">
        {item.type}
        {item.infrared && " / 赤外線"}
        {item.hub && ` / 本体: ${item.hub}`}
      </span>
      {item.buttons.length > 0 && <span className="note">ボタン: {item.buttons.join("、")}</span>}
      {item.roomHints.length > 0 && <span className="note">部屋・グループらしい項目: {item.roomHints.join("、")}</span>}
    </li>
  );
}

function ProviderPanel({
  title,
  result,
  settingsHref,
  settingsLabel,
}: {
  title: string;
  result: ProviderResult;
  settingsHref: string;
  settingsLabel: string;
}) {
  if (result.status === "unconfigured") {
    return (
      <Panel title={title}>
        <Note>トークンが未設定です。</Note>
        <Link href={settingsHref}>{settingsLabel} ›</Link>
      </Panel>
    );
  }
  if (result.status === "error") {
    return (
      <Panel title={title}>
        <Note tone="error">{result.message}</Note>
        <Link href={settingsHref}>{settingsLabel} ›</Link>
      </Panel>
    );
  }
  const noButtons = result.items.every((i) => i.buttons.length === 0);
  const noRooms = result.items.every((i) => i.roomHints.length === 0);
  return (
    <Panel title={title} aside={`${result.items.length}台`}>
      {result.items.length === 0 ? (
        <Note>登録された家電がありません。</Note>
      ) : (
        <>
          <ul className="kaden-list">
            {result.items.map((item, i) => (
              <ItemRow key={i} item={item} />
            ))}
          </ul>
          {noButtons && <Note>ボタンの名前は、返ってきませんでした。</Note>}
          {noRooms && <Note>部屋・グループらしい項目は、返ってきませんでした。</Note>}
          <details className="kaden-fields">
            <summary>返ってきた項目の名前(確認用)</summary>
            <p className="note">{result.fields.join("、")}</p>
          </details>
        </>
      )}
      {result.remaining !== null && <Note>Nature に問い合わせできる残り: {result.remaining}回(5分で30回まで)</Note>}
    </Panel>
  );
}

export default function KadenScreen({ apiFetch, feature }: FeatureScreenProps) {
  const [list, setList] = useState<KadenList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setBusy(true);
    setError(null);
    try {
      setList((await (await apiFetch("/list")).json()) as KadenList);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "一覧を読めませんでした");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <Panel title="家電の一覧">
        <Note>SwitchBot と Nature に登録した家電を読み込みます。家電の操作は、まだできません。</Note>
        <Button disabled={busy} onClick={load}>
          {busy ? "取得中…" : list ? "もう一度取得する" : "家電の一覧を取得"}
        </Button>
        {list && <Note>{jstTime(new Date(list.fetchedAt))} に取得(保存はしていません)</Note>}
        {error && <Note tone="error">{error}</Note>}
      </Panel>
      {list && (
        <>
          <ProviderPanel title="SwitchBot" result={list.switchbot} settingsHref="/settings/" settingsLabel="共通の設定を開く" />
          <ProviderPanel title="Nature Remo" result={list.nature} settingsHref={`/${feature.id}/settings/`} settingsLabel="さぶリモの設定を開く" />
        </>
      )}
    </div>
  );
}
