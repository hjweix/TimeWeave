import { describe, expect, it } from "vitest";
import { formatLunarDate, lunarMonthDay } from "./lunarDate";

const MONTH_NAMES = ["正月", "二月", "三月", "四月", "五月", "六月", "七月", "八月", "九月", "十月", "十一月", "腊月"];
const DIGITS = ["", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];
const LEAP = "闰";

function icuMonthDay(formatter: Intl.DateTimeFormat, date: string): string {
  const parts = formatter.formatToParts(new Date(`${date}T12:00:00+08:00`));
  const month = parts.find((part) => part.type === "month")?.value ?? "";
  const day = Number(parts.find((part) => part.type === "day")?.value);
  const leap = month.startsWith(LEAP);
  const clean = leap ? month.slice(1) : month;
  if (MONTH_NAMES.indexOf(clean) < 0 || !Number.isInteger(day)) return "";
  const dayText = day <= 10
    ? `初${DIGITS[day]}`
    : day === 20
      ? "二十"
      : day === 30
        ? "三十"
        : `${day < 20 ? "十" : "廿"}${DIGITS[day % 10]}`;
  return `${leap ? LEAP : ""}${clean}${dayText}`;
}

describe("formatLunarDate", () => {
  it("formats known dates", () => {
    expect(formatLunarDate("2026-11-20")).toBe("农历十月十二");
    expect(formatLunarDate("2026-02-17")).toBe("农历正月初一");
    expect(formatLunarDate("2027-02-06")).toBe("农历腊月三十");
    expect(formatLunarDate("2025-08-01")).toBe("农历闰六月初八");
  });

  it("returns an empty string for invalid or out-of-range dates", () => {
    expect(formatLunarDate("")).toBe("");
    expect(formatLunarDate("2026-13-01")).toBe("");
    expect(formatLunarDate("1900-01-01")).toBe("");
  });

  it("matches the ICU chinese calendar for every supported day", () => {
    const formatter = new Intl.DateTimeFormat("zh-CN-u-ca-chinese", {
      month: "long",
      day: "numeric",
      numberingSystem: "latn",
      timeZone: "Asia/Shanghai",
    });
    if (formatter.resolvedOptions().calendar !== "chinese") return;

    const mismatches: string[] = [];
    for (let stamp = Date.UTC(1900, 0, 31); stamp < Date.UTC(2102, 0, 1); stamp += 86400000) {
      const date = new Date(stamp).toISOString().slice(0, 10);
      const expected = icuMonthDay(formatter, date);
      if (!expected) continue;
      const actual = lunarMonthDay(date);
      if (actual !== expected && mismatches.length < 5) mismatches.push(`${date}: ${actual} != ${expected}`);
    }
    expect(mismatches).toEqual([]);
  }, 60_000);
});
