/** 画面全体の切り替え。どの機能があるかは引数で受け取り、個別の機能のことは知らない。 */
import { APP_INFO } from "../shared/app";
import { FEATURE_SETTINGS_SUBPATH, NOTIFICATIONS_PATH, type FeatureMeta } from "../shared/feature";
import { FeatureShell, type FeatureScreenLoader } from "./FeatureShell";
import { Header, HOME_BACK } from "./Header";
import { Home } from "./Home";
import { NotificationsPage } from "./NotificationsPage";
import { Link, usePath } from "./router";
import { HomeOrderPage } from "./settings/HomeOrderPage";
import { IconsPage } from "./settings/IconsPage";
import { SettingsPage } from "./settings/SettingsPage";
import { WidgetPage } from "./settings/WidgetPage";
import { DeveloperPage } from "./settings/DeveloperPage";
import { DEVELOPER_PATH } from "../shared/developer";
import { useWidgetNavigation } from "./widget-nav";

export interface AppProps {
  features: readonly FeatureMeta[];
  loaders: Readonly<Record<string, FeatureScreenLoader>>;
}

export function App({ features, loaders }: AppProps) {
  const path = usePath();
  // ウィジェットを押して開いたときは、押した場所の画面へ移る
  useWidgetNavigation();

  if (path === "/") return <Home appName={APP_INFO.name} />;
  if (path === NOTIFICATIONS_PATH) return <NotificationsPage />;
  if (path === "/settings/order/") return <HomeOrderPage />;
  if (path === "/settings/icons/") return <IconsPage />;
  if (path === "/settings/widget/") return <WidgetPage />;
  if (path === DEVELOPER_PATH) return <DeveloperPage />;
  if (path.startsWith("/settings/")) return <SettingsPage appName={APP_INFO.name} features={features} />;

  const id = path.split("/")[1] ?? "";
  // 外部のアプリは、設定画面(/<機能ID>/settings/)だけをこのアプリの中に持つ
  const isSettings = path === `/${id}${FEATURE_SETTINGS_SUBPATH}`;
  const feature = features.find((f) => f.id === id && (f.kind === "internal" || isSettings));
  if (feature) return <FeatureShell key={feature.id} feature={feature} loader={loaders[feature.id]} path={path} />;

  return (
    <div className="page">
      <Header title="見つかりません" back={HOME_BACK} />
      <main className="feature">
        <p className="message">このページはありません。</p>
        <Link href="/">ホームに戻る</Link>
      </main>
    </div>
  );
}
