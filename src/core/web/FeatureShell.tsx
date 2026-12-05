/**
 * 各機能の画面の外枠。共通ヘッダーの下に、機能の画面を読み込んで表示する。
 * 左上の戻るボタン(引き継ぎメモ 14 節): 機能のトップ → ホーム、機能の設定・機能の中の画面 → 機能のトップ。
 * 機能の中の画面は、useBackLink で戻り先を変えられる。
 */
import { lazy, Suspense, useMemo, useState, type ComponentType } from "react";
import { FEATURE_SETTINGS_SUBPATH, featureSettingsPath, headerLinkIconId, type FeatureMeta } from "../shared/feature";
import { apiFetch } from "./api";
import type { FeatureScreenProps } from "./feature-api";
import { BackLinkContext, type BackTarget } from "./back-link";
import { Header, HOME_BACK, type BackLink } from "./Header";
import { Link } from "./router";
import { SettingsSections } from "./settings/SettingsSections";

export type FeatureScreenLoader = () => Promise<{
  default: ComponentType<FeatureScreenProps>;
  /** 機能の設定画面に、宣言した設定項目の下へ足す独自の欄(web.tsx が SettingsPanel を書き出したときだけ) */
  SettingsPanel?: ComponentType<FeatureScreenProps>;
}>;

function Empty(_props: FeatureScreenProps) {
  return null;
}

function NoScreen({ feature }: FeatureScreenProps) {
  return <p className="message">「{feature.name}」の画面はまだありません。</p>;
}

export function FeatureShell({
  feature,
  loader,
  path,
}: {
  feature: FeatureMeta;
  loader: FeatureScreenLoader | undefined;
  path: string;
}) {
  const Screen = useMemo(() => (loader ? lazy(loader) : NoScreen), [loader]);
  const Extra = useMemo<ComponentType<FeatureScreenProps>>(
    () => (loader ? lazy(async () => ({ default: (await loader()).SettingsPanel ?? Empty })) : Empty),
    [loader],
  );
  const subPath = path.slice(`/${feature.id}`.length) || "/";
  const [override, setOverride] = useState<BackTarget | null>(null);
  const featureLabel = feature.shortName ?? feature.name;
  const featureTop: BackLink = feature.kind === "internal" ? { label: featureLabel, href: `/${feature.id}/` } : HOME_BACK;
  const featureApi = useMemo(
    () => (p: string, init?: RequestInit) => apiFetch(`/api/f/${feature.id}${p.startsWith("/") ? p : `/${p}`}`, init),
    [feature.id],
  );

  // 設定や通知がある機能は、右上に、その機能の設定画面への入口を出す
  const hasSettings = (feature.settings?.length ?? 0) > 0 || (feature.notifications?.length ?? 0) > 0;
  const onSettings = subPath === FEATURE_SETTINGS_SUBPATH;

  if (onSettings) {
    return (
      <div className="page">
        <Header title={`${featureLabel}の設定`} back={featureTop} />
        <main className="settings" data-feature={feature.id} style={{ ["--feature-color" as string]: feature.color }}>
          <div className="settings-nav settings-nav--end">
            <Link href="/settings/">アプリ全体の設定 ›</Link>
          </div>
          <SettingsSections only={feature.id} />
          <Suspense fallback={null}>
            <div className="settings-extra">
              <Extra feature={feature} apiFetch={featureApi} subPath={subPath} />
            </div>
          </Suspense>
        </main>
      </div>
    );
  }

  return (
    <div className="page">
      <Header
        title={feature.name}
        back={subPath === "/" ? HOME_BACK : override ? { label: override.label ?? featureLabel, href: override.href } : featureTop}
        showSettings={hasSettings}
        settingsHref={featureSettingsPath(feature.id)}
        appLink={
          feature.headerLink && {
            label: feature.headerLink.label,
            url: feature.headerLink.url,
            // 設定の「アイコン」で登録したもの(…-link)を優先し、無ければ宣言の icon、それも無ければ文字
            icons: [`/pwa/${headerLinkIconId(feature.id)}/icon-180.png?custom=1`, ...(feature.headerLink.icon ? [feature.headerLink.icon] : [])],
          }
        }
      />
      {/* data-feature と --feature-color で、機能ごとの見た目の調整を、この機能の画面の中だけに限る */}
      <main className="feature" data-feature={feature.id} style={{ ["--feature-color" as string]: feature.color }}>
        <BackLinkContext.Provider value={setOverride}>
          <Suspense fallback={<p className="message">読み込み中…</p>}>
            <Screen feature={feature} apiFetch={featureApi} subPath={subPath} />
          </Suspense>
        </BackLinkContext.Provider>
      </main>
    </div>
  );
}
