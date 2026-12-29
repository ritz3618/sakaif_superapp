/** さぶリモの画面(手順3の「まず試す版」。部屋ごとに並べる本番の画面は、実機の結果を見てから作る)。 */
import { useEffect, useState } from "react";
import { ApiError, Note, type FeatureScreenProps } from "../../core/web/feature-api";
import type { KadenDevice } from "./shared/types";
import { ListPanels } from "./web/ListPanels";
import { TryPanels } from "./web/TryPanels";
import "./kaden.css";

export default function KadenScreen(props: FeatureScreenProps) {
  const { apiFetch } = props;
  const [devices, setDevices] = useState<KadenDevice[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch("/devices")
      .then(async (res) => setDevices((await res.json()) as KadenDevice[]))
      .catch((e: unknown) => setError(e instanceof ApiError ? e.message : "保存してある家電を読めませんでした"));
  }, [apiFetch]);

  const update = (next: KadenDevice) => setDevices((all) => all?.map((d) => (d.id === next.id ? next : d)) ?? null);

  return (
    <div>
      {error && <Note tone="error">{error}</Note>}
      {!devices && !error && <Note>読み込み中…</Note>}
      {devices?.length === 0 && <Note>まず、下の「家電の一覧を取得」を押してください。操作の欄が出ます。</Note>}
      {devices && devices.length > 0 && <TryPanels devices={devices} apiFetch={apiFetch} onChange={update} />}
      <ListPanels {...props} onDevices={setDevices} />
    </div>
  );
}
