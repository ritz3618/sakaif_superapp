import { useState } from "react";
import { NotificationButton } from "./NotificationButton";
import { Link } from "./router";

/**
 * 外部のアプリを開くボタン。同じ画面のままのリンクにする(ユニバーサルリンクなら、押すとそのアプリが立ち上がる)。
 * アイコンは、設定の「アイコン」で登録したもの → 宣言の icon → 名前の文字 の順に、使えるものを出す。
 */
function AppLink({ label, url, icons }: { label: string; url: string; icons: readonly string[] }) {
  const [failed, setFailed] = useState(0);
  const icon = icons[failed];
  return (
    <a href={url} className={icon ? "header-app-icon" : "header-app-button"} rel="noreferrer" aria-label={`${label}を開く`}>
      {icon ? (
        <img key={icon} src={icon} alt="" width={30} height={30} referrerPolicy="no-referrer" onError={() => setFailed((n) => n + 1)} />
      ) : (
        label
      )}
    </a>
  );
}

/** 左上の戻るボタンの行き先。ブラウザの履歴ではなく、画面の上下関係で決める(引き継ぎメモ 14 節) */
export interface BackLink {
  /** 戻る先の名前(「‹ ホーム」「‹ 設定」など) */
  label: string;
  href: string;
}

export const HOME_BACK: BackLink = { label: "ホーム", href: "/" };
export const SETTINGS_BACK: BackLink = { label: "設定", href: "/settings/" };

interface HeaderProps {
  title: string;
  /**
   * 左に出す戻るボタン(ホーム以外の画面では必ず出す)。1つ上の画面へ戻す。
   * 通知・ウィジェット・ショートカットから開いたときは戻る履歴が無いので、履歴ではなく行き先を決めておく
   */
  back?: BackLink;
  /** 右側に「設定」へのリンクを出す */
  showSettings?: boolean;
  /** 「設定」のリンク先(省略時はアプリ全体の設定 /settings/) */
  settingsHref?: string;
  /** 右側に出す、外部のアプリを開くボタン(icons は、使いたい順のアイコンの URL) */
  appLink?: { label: string; url: string; icons: readonly string[] };
  /** 左に出す通知ボタン(ホームだけ)。imageUrl はキャラクターの画像(無ければベルの絵) */
  notifications?: { unread: number; imageUrl: string | null | undefined };
  /** 見出しの文字を押したとき(設定画面の、開発者向けのボタンを出す操作に使う) */
  onTitleTap?: () => void;
  /** 右側に出すリンク(設定画面の「開発者向け」など) */
  rightLink?: { label: string; href: string };
}

/** 共通ヘッダー。ホーム以外の画面には、1つ上の画面へ戻るボタンが付く。 */
export function Header({
  title,
  back,
  showSettings = false,
  settingsHref = "/settings/",
  appLink,
  notifications,
  onTitleTap,
  rightLink,
}: HeaderProps) {
  return (
    <header className="app-header">
      <div className="app-header__side">
        {notifications && <NotificationButton unread={notifications.unread} imageUrl={notifications.imageUrl} />}
        {back && (
          <Link href={back.href} className="header-button header-button--back" aria-label={`${back.label}に戻る`}>
            <span aria-hidden="true">‹</span>
            <span className="header-button__label">{back.label}</span>
          </Link>
        )}
      </div>
      <h1 className={onTitleTap ? "app-header__title app-header__title--tappable" : "app-header__title"} onClick={onTitleTap}>
        {title}
      </h1>
      <div className="app-header__side app-header__side--right">
        {appLink && <AppLink {...appLink} />}
        {rightLink && (
          <Link href={rightLink.href} className="header-button">
            {rightLink.label}
          </Link>
        )}
        {showSettings && (
          <Link href={settingsHref} className="header-button" aria-label="設定">
            設定
          </Link>
        )}
      </div>
    </header>
  );
}
