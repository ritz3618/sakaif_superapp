/**
 * 定期処理の失敗を、エラー通知の文面({内容} と {対処})つきで知らせるためのエラー。
 * 機能は、定期処理(scheduled.run)の中で throw new JobError({ 内容, 対処 }, 詳しい理由) を投げる。
 * 詳しい理由は通知の本文には入れず、設定の「状態」に出す(2026-12-01 ユーザー了承)。
 */

export interface JobErrorHint {
  /** 失敗した処理(例: 「〇〇の取得」)。エラー通知の {内容} */
  内容: string;
  /** どうすればよいかの一言(キャラクターの口調、例: 「設定画面で〇〇を確かめてね」)。エラー通知の {対処} */
  対処: string;
}

/** JobError でない失敗のときの {内容} と {対処} */
export const DEFAULT_JOB_HINT: JobErrorHint = {
  内容: "定期処理",
  対処: "アプリの設定の「状態」で詳しい内容を見てね",
};

export class JobError extends Error {
  constructor(
    readonly hint: JobErrorHint,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "JobError";
  }

  /**
   * 1回の定期処理で、いくつかの処理が失敗したときに1つにまとめる(1つだけなら、そのまま返す)。
   * {内容} は「Aと B」のようにつなぎ、{対処} は並べる。
   */
  static combine(errors: readonly unknown[]): Error {
    if (errors.length === 1 && errors[0] instanceof Error) return errors[0];
    const hints = errors.map(jobErrorHint);
    const unique = (xs: string[]) => [...new Set(xs)];
    const message = errors.map((e) => (e instanceof Error ? e.message : String(e))).join(" / ");
    return new JobError(
      { 内容: unique(hints.map((h) => h.内容)).join("と"), 対処: unique(hints.map((h) => h.対処)).join(" ") },
      message,
    );
  }
}

/** 失敗から {内容} と {対処} を取り出す(JobError でなければ既定の値) */
export function jobErrorHint(error: unknown): JobErrorHint {
  return error instanceof JobError ? error.hint : DEFAULT_JOB_HINT;
}
