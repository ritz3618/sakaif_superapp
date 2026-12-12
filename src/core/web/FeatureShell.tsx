/**
 * 各機能の画面の外枠。共通ヘッダーの下に、機能の画面を読み込んで表示する。
 * 左上の戻るボタン(引き継ぎメモ 14 節): 機能のトップ → ホーム、機能の設定・機能の中の画面 → 機能のトップ。
 * 機能の中の画面は、useBackLink で戻り先を変えられる。
 * 機能の設定画面には「この機能をホーム画面に追加」を置き、押すと機能のトップの上に手順を出す(2026-12-12)。
 */
import { Component, lazy, Suspense, useEffect, useMemo, useState, type ComponentType, type ReactNode } from "react";
import {
  addToHomeGuidePath,
  hasAddToHomeParam,
  shouldShowAddToHomeGuide,
  withoutAddToHomeParam,
} from "../shared/add-to-home";
import { FEATURE_SETTINGS_SUBPATH, featureSettingsPath, headerLinkIconId, type FeatureMeta } from "../shared/feature";
import { AddToHomeGuide } from "./AddToHomeGuide";
import { apiFetch } from "./api";
import type { FeatureScreenProps } from "./feature-api";
import { BackLinkContext, type BackTarget } from "./back-link";
import { isStandalone } from "./device";
import { Header, HOME_BACK, type BackLink } from "./Header";
import { Link } from "./router";
import { SettingsSections } from "./settings/SettingsSections";

export type FeatureScreenLoader = () => Promise<{
  default: ComponentType<FeatureScreenProps>;
  /** 機能の設定画面に、宣言した設定項目の下へ足す独自の欄(web.tsx が SettingsPanel を書き出したときだけ) */
  SettingsPanel?: ComponentType<FeatureScreenProps>;
}>;

/**
 * 機能の画面で起きたエラーを受け止め、真っ白にせずに知らせを出す(2026-12-10)。
 * 以前は、機能の画面の中のエラーで、アプリ全体が真っ白になっていた(食事記録で、古い版が保存した状態を出して落ちた件)。
 */
class ScreenErrorBoundary extends Component<{ children: ReactNode }, { error: string | null }> {
  override state = { error: null as string | null };

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error.message : String(error) };
  }

  override render() {
    if (this.state.error === null) return this.props.children;
    return (
      <div className="message">
        <p>画面を表示できませんでした。読み込み直すと直ることがあります。</p>
        <p className="note">{this.state.error}</p>
        <button type="button" onClick={() => window.location.reload()}>
          読み込み直す
        </button>
      </div>
    );
  }
}

/** 設定画面のボタンから来たかの印(ホーム画面のアイコンから開いているときに、案内を出すかの判断に使う) */
const ADD_TO_HOME_FLAG = "sabu6.addToHome";

function markOpenedFromSettings(): void {
  try {
    sessionStorage.setItem(ADD_TO_HOME_FLAG, "1");
  } catch {
    // 保存できない環境では、印を付けないだけ
  }
}

/** 印を読み、読んだら消す */
function takeOpenedFromSettings(): boolean {
  try {
    const value = sessionStorage.getItem(ADD_TO_HOME_FLAG) === "1";
    sessionStorage.removeItem(ADD_TO_HOME_FLAG);
    return value;
  } catch {
    return false;
  }
}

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
  const [guideOpen, setGuideOpen] = useState(false);
  const featureLabel = feature.shortName ?? feature.name;
  const featureTop: BackLink = feature.kind === "internal" ? { label: featureLabel, href: `/${feature.id}/` } : HOME_BACK;
  const featureApi = useMemo(
    () => (p: string, init?: RequestInit) => apiFetch(`/api/f/${feature.id}${p.startsWith("/") ? p : `/${p}`}`, init),
    [feature.id],
  );

  // 設定や通知がある機能は、右上に、その機能の設定画面への入口を出す
  const hasSettings = (feature.settings?.length ?? 0) > 0 || (feature.notifications?.length ?? 0) > 0;
  const onSettings = subPath === FEATURE_SETTINGS_SUBPATH;

  // 案内の印が付いた URL で機能のトップを開いたら、手順を出し、印は URL からすぐ消す
  useEffect(() => {
    if (subPath !== "/") {
      setGuideOpen(false);
      return;
    }
    const { pathname, search, hash } = window.location;
    if (!hasAddToHomeParam(search)) return;
    if (shouldShowAddToHomeGuide(isStandalone(), takeOpenedFromSettings())) setGuideOpen(true);
    window.history.replaceState(null, "", `${pathname}${withoutAddToHomeParam(search)}${hash}`);
  }, [subPath]);

  if (onSettings) {
    return (
      <div className="page">
        <Header title={`${featureLabel}の設定`} back={featureTop} />
        <main className="settings" data-feature={feature.id} style={{ ["--feature-color" as string]: feature.color }}>
          <div className="settings-nav settings-nav--end">
            <Link href="/settings/">アプリ全体の設定 ›</Link>
          </div>
          <SettingsSections only={feature.id} />
          <ScreenErrorBoundary>
            <Suspense fallback={null}>
              <div className="settings-extra">
                <Extra feature={feature} apiFetch={featureApi} subPath={subPath} />
              </div>
            </Suspense>
          </ScreenErrorBoundary>
          {feature.kind === "internal" && (
            <section className="panel">
              <h2>ホーム画面</h2>
              <ul className="link-list">
                <li>
                  <Link href={addToHomeGuidePath(feature.id)} onClick={markOpenedFromSettings}>
                    この機能をホーム画面に追加
                  </Link>
                  <span className="note">「{featureLabel}」だけのアイコンを、iPhone のホーム画面に置く手順です。</span>
                </li>
              </ul>
            </section>
          )}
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
        {guideOpen && subPath === "/" && <AddToHomeGuide feature={feature} onClose={() => setGuideOpen(false)} />}
        <BackLinkContext.Provider value={setOverride}>
          <ScreenErrorBoundary key={subPath}>
            <Suspense fallback={<p className="message">読み込み中…</p>}>
              <Screen feature={feature} apiFetch={featureApi} subPath={subPath} />
            </Suspense>
          </ScreenErrorBoundary>
        </BackLinkContext.Provider>
      </main>
    </div>
  );
}
