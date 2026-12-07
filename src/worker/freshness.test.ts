import { describe, expect, it } from "vitest";
import { freshness, todayInJapan } from "./freshness";

const TODAY = "2026-12-07";

describe("freshness", () => {
  it.each([
    ["2026-09-07", "fresh"],
    ["2026-09-06", "check"],
    ["2025-12-07", "check"],
    ["2025-12-06", "stale"],
  ])("災害と時事の分野は、3か月以内なら新しく、1年を超えると古い（%s → %s）", (updatedOn, expected) => {
    expect(freshness(updatedOn, "short", TODAY)).toBe(expected);
  });

  it.each([
    ["2025-12-07", "fresh"],
    ["2025-12-06", "check"],
    ["2023-12-07", "check"],
    ["2023-12-06", "stale"],
  ])("その他の分野は、1年以内なら新しく、3年を超えると古い（%s → %s）", (updatedOn, expected) => {
    expect(freshness(updatedOn, "normal", TODAY)).toBe(expected);
  });

  it("更新日が不明なら要確認にする", () => {
    expect(freshness(null, "normal", TODAY)).toBe("check");
  });

  it("日付は日本時間で決める", () => {
    expect(todayInJapan(new Date("2026-12-06T15:00:00Z"))).toBe("2026-12-07");
    expect(todayInJapan(new Date("2026-12-06T14:59:59Z"))).toBe("2026-12-06");
  });
});
