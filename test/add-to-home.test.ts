import { describe, expect, it } from "vitest";
import {
  addToHomeGuidePath,
  hasAddToHomeParam,
  shouldShowAddToHomeGuide,
  withoutAddToHomeParam,
} from "../src/core/shared/add-to-home";

describe("機能をホーム画面に追加する案内", () => {
  it("案内の印は、機能のトップに付ける", () => {
    expect(addToHomeGuidePath("x1")).toBe("/x1/?guide=home-screen");
    expect(hasAddToHomeParam("?guide=home-screen")).toBe(true);
    expect(hasAddToHomeParam("?launch=x1&guide=home-screen")).toBe(true);
    expect(hasAddToHomeParam("")).toBe(false);
    expect(hasAddToHomeParam("?guide=other")).toBe(false);
  });

  it("印を消すと、ほかの値だけが残る(何も無ければ空)", () => {
    expect(withoutAddToHomeParam("?guide=home-screen")).toBe("");
    expect(withoutAddToHomeParam("?a=1&guide=home-screen")).toBe("?a=1");
    expect(withoutAddToHomeParam("")).toBe("");
  });

  it("ブラウザでは印があれば出し、ホーム画面のアイコンからは設定画面のボタンから来たときだけ出す", () => {
    expect(shouldShowAddToHomeGuide(false, false)).toBe(true);
    expect(shouldShowAddToHomeGuide(true, true)).toBe(true);
    expect(shouldShowAddToHomeGuide(true, false)).toBe(false);
  });
});
