import { addDays, normalizeDateInput, timeOfMinutes } from "./time";
import type { Task } from "../types";

const digits = "零一二三四五六七八九";
function numberOf(text: string): number {
  if (/^\d+$/.test(text)) return Number(text);
  if (!/^[零一二两三四五六七八九十]+$/.test(text)) return NaN;
  const parts = text.replace("两", "二").split("十");
  if (parts.length === 1 && parts[0].length === 1) return digits.indexOf(parts[0]);
  if (parts.length !== 2 || parts.some(p => p.length > 1)) return NaN;
  return digits.indexOf(parts[0] || "一") * 10 + digits.indexOf(parts[1] || "零");
}

function clockOf(input: string): string {
  const match = /^(凌晨|早上|上午|中午|下午|晚上)?(?:(\d{1,2})[:：](\d{2})|([零一二两三四五六七八九十\d]{1,3})点(?:(半)|([零一二两三四五六七八九十\d]{1,3})分?)?)$/.exec(input);
  if (!match) return "";
  const [, period, h, m, hourText, half, minutes] = match;
  let hour = numberOf(h || hourText);
  const minute = half ? 30 : numberOf(m || minutes || "0");
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || hour > 23 || minute > 59) return "";
  if (period) {
    if (hour > 12 || (!hour && period !== "凌晨")) return "";
    if (period === "中午" && ![11,12,1].includes(hour)) return "";
    if ((period === "上午" || period === "早上") && hour === 12) return "";
    if (period === "晚上" && hour === 12) return "";
    if (period === "凌晨" && hour === 12) hour = 0;
    if (hour < 12 && (period === "下午" || period === "晚上" || (period === "中午" && hour === 1))) hour += 12;
  } else if (!h && hour > 0 && hour < 12) return "";
  return timeOfMinutes(hour * 60 + minute);
}

// Only recognize an explicit scheduling instruction. Never invent a missing field.
export function parseLocalSchedule(text: string, today: string) {
  const blank = { date: "", time: "", title: "", duration: null as number | null };
  const instruction = text.trim().replace(/^请(?:帮我)?/, "");
  const verb = instruction.indexOf("安排");
  if (verb < 0) return blank;
  const prefix = instruction.slice(0, verb).replace(/[\s，,]/g, "");
  const dateToken = prefix.match(/^(今天|明天|后天|\d{4}-\d{2}-\d{2})/)?.[0] ?? "";
  const offset = ["今天","明天","后天"].indexOf(dateToken);
  const date = offset >= 0 ? addDays(today, offset) : normalizeDateInput(dateToken) ?? "";
  const clock = prefix.slice(dateToken.length);
  const time = clockOf(clock);
  if (clock && !time && !/^[一二两三四五六七八九十\d]+点半?$/.test(clock)) return blank;
  const tail = instruction.slice(verb + "安排".length).trim();
  const suffix = /(?:[，,\s]+)(半小时|([零一二两三四五六七八九十\d]+)(分钟|小时))[。！]?$/.exec(tail);
  const duration = suffix ? suffix[1] === "半小时" ? 30 : numberOf(suffix[2]) * (suffix[3] === "小时" ? 60 : 1) : null;
  return { date, time, title: tail.slice(0, suffix?.index).trim(), duration: duration && duration > 0 && duration < 1440 ? duration : null };
}

export function matchingTasks<T extends Pick<Task, "id" | "title" | "status" | "unscheduled">>(tasks: T[], title: string) {
  const pending = tasks.filter(task => task.status === "pending" && task.unscheduled !== false);
  const exact = pending.filter(task => task.title === title);
  return exact.length ? exact : pending.filter(task => task.title.includes(title));
}
