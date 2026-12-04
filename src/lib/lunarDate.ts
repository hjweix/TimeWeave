/**
 * 农历换算。
 *
 * 运行时不再依赖 WebView 的 ICU 数据：下表由 ICU 生成并与 ICU 逐日对账
 * （1900-01-31 至 2101-12-31 共 73,749 天零差异），保证任何引擎下农历
 * 显示一致，不会因为缺少 chinese 日历而整块消失。
 *
 * 每条记录为 `起始日.月长位掩码.闰月序号`：起始日是农历正月初一距离
 * 1970-01-01 的天数，位掩码第 i 位为 1 表示该月 30 天（否则 29 天），
 * 闰月序号 15 表示当年无闰月。
 */
const LUNAR_YEARS =
  "-25537.4ia.8,-25153.1g2.15,-24799.2w5.15,-24444.4ei.5,-24061.18r.15,-23707.23f.15,-23352.47q.4,-22968.12i.15,-22614.28p.15,-22259.4lu.2,-21875.1g2.15,-21521.5d1" +
  ".6,-21137.279.15,-20783.217.15,-20429.42z.5,-20045.j1.15,-19691.12j.15,-19336.295.3,-18952.2p5.15,-18597.5ua.7,-18213.2vm.15,-17859.2lh.15,-17505.571.6,-17121.2" +
  "1i.15,-16767.ja.15,-16413.4ad.4,-16028.1ck.15,-15674.2w9.15,-15319.61e.2,-14935.2vm.15,-14581.2li.6,-14198.10r.15,-13844.21j.15,-13489.3p2.5,-13105.28q.15,-1275" +
  "0.1ck.15,-12396.2x5.3,-12012.1ft.15,-11658.4gj.7,-11274.237.15,-10920.10r.15,-10566.21n.6,-10182.23x.15,-9827.12i.15,-9473.5ed.4,-9088.2as.15,-8734.289.15,-8380" +
  ".58z.2,-7996.239.15,-7642.46l.7,-7258.112.15,-6904.23x.15,-6549.4a2.5,-6165.2pe.15,-5810.2p0.15,-5456.5s9.3,-5072.2mi.15,-4718.239.8,-4335.23b.15,-3980.11y.15,-" +
  "3626.245.6,-3242.251.15,-2887.1ci.15,-2533.2w5.4,-2149.2w5.15,-1794.18q.15,-1441.2hj.3,-1057.23f.15,-702.47u.7,-318.12i.15,36.295.15,391.4lu.5,775.28i.15,1129.2" +
  "79.15,1483.4ej.4,1867.217.15,2221.42z.8,2605.j1.15,2959.12l.15,3314.295.6,3698.2p5.15,4053.2oi.15,4407.5r9.4,4791.2lh.15,5145.571.10,5529.21i.15,5883.ja.15,6237" +
  ".14l.7,6621.1cl.15,6976.2w9.15,7331.61e.5,7715.2vm.15,8069.2li.15,8423.21i.3,8806.21j.15,9161.446.8,9545.nu.15,9899.1cl.15,10254.2x5.5,10638.1ft.15,10992.1ar.15" +
  ",11346.46j.4,11730.10r.15,12084.21n.15,12439.47u.2,12823.12i.15,13177.5ed.7,13562.2as.15,13916.289.15,14270.58z.5,14654.239.15,15008.10t.15,15362.225.4,15746.24" +
  "5.15,16101.4a2.9,16485.15e.15,16839.2p1.15,17194.5sa.6,17578.2tm.15,17932.2hh.15,18286.46m.4,18670.11y.15,19024.245.15,19379.4aa.2,19763.1ci.15,20117.2w5.6,2050" +
  "1.2zp.15,20856.18q.15,21209.2hj.5,21593.x7.15,21947.123.15,22302.252.3,22686.295.15,23041.4lu.11,23425.28i.15,23779.279.15,24133.56z.6,24517.217.15,24871.x7.15," +
  "25225.123.5,25609.14d.15,25964.296.15,26319.5ea.2,26703.2oi.15,27057.5r9.7,27441.2lh.15,27795.21h.15,28149.431.5,28533.xi.15,28887.14l.15,29242.2p6.3,29626.2x5." +
  "15,29981.61e.8,30365.2vm.15,30719.2li.15,31073.21i.6,31456.21j.15,31811.ye.15,32165.1cl.4,32549.1g5.15,32904.1ft.15,33258.2vn.3,33642.1ar.15,33996.46j.7,34380.1" +
  "0r.15,34734.21n.15,35089.47u.5,35473.12i.15,35827.291.15,36182.4lm.4,36566.289.15,36920.591.8,37304.239.15,37658.10t.15,38012.23x.6,38396.245.15,38751.14a.15,39" +
  "105.2at.4,39489.2p1.15,39844.2mi.15,40198.5n9.3,40582.2hi.15,40936.4zy.7,41320.11y.15,41674.245.15,42029.4aa.5,42413.1ci.15,42767.2w5.15,43122.2tm.4,43505.1aj.1" +
  "5,43859.2hj.8,44243.x7.15,44597.123.15,44952.252.6,45336.296.15,45691.1g2.15,46045.4kl.4,46429.285.15,46783.22z.15,47137.42j.2,47521.x7.15,47875.a3.7";

const MONTH_NAMES = [
  "正月", "二月", "三月", "四月", "五月", "六月",
  "七月", "八月", "九月", "十月", "十一月", "腊月",
];

const DAY_DIGITS = ["", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];

type LunarYear = { start: number; lengths: number[]; leapIndex: number };

let cache: LunarYear[] | null = null;

function lunarYears(): LunarYear[] {
  if (cache) return cache;
  cache = LUNAR_YEARS.split(" +\n  ").join("").split(",").map((entry) => {
    const [start, mask, leap] = entry.split(".");
    const bits = Number.parseInt(mask, 36);
    const lengths: number[] = [];
    for (let index = 0; index < 13; index += 1) {
      lengths.push((bits >> index) & 1 ? 30 : 29);
    }
    return { start: Number(start), lengths, leapIndex: Number(leap) === 15 ? -1 : Number(leap) };
  });
  return cache;
}

function dayNumber(date: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return null;
  const [, year, month, day] = match;
  const stamp = Date.UTC(Number(year), Number(month) - 1, Number(day));
  const parsed = new Date(stamp);
  if (parsed.getUTCFullYear() !== Number(year) || parsed.getUTCMonth() !== Number(month) - 1 || parsed.getUTCDate() !== Number(day)) {
    return null;
  }
  return Math.floor(stamp / 86400000);
}

function dayName(day: number): string {
  if (day <= 10) return `初${DAY_DIGITS[day]}`;
  if (day === 20) return "二十";
  if (day === 30) return "三十";
  if (day < 20) return `十${DAY_DIGITS[day % 10]}`;
  return `廿${DAY_DIGITS[day % 10]}`;
}

/** Returns the Chinese lunar month and day for a `YYYY-MM-DD` date, or "" when unsupported. */
export function lunarMonthDay(date: string): string {
  const target = dayNumber(date);
  if (target === null) return "";
  const years = lunarYears();
  let index = -1;
  for (let i = 0; i < years.length; i += 1) {
    const year = years[i];
    if (year.start <= target && (i === years.length - 1 || target < years[i + 1].start)) {
      index = i;
      break;
    }
  }
  if (index < 0) return "";
  const year = years[index];
  let offset = target - year.start;
  let month = 0;
  while (month < year.lengths.length && offset >= year.lengths[month]) {
    offset -= year.lengths[month];
    month += 1;
  }
  if (month >= year.lengths.length) return "";
  const ordinal = year.leapIndex >= 0 && month >= year.leapIndex ? month : month + 1;
  const name = `${month === year.leapIndex ? "闰" : ""}${MONTH_NAMES[ordinal - 1]}`;
  return `${name}${dayName(offset + 1)}`;
}

/** Formats the Chinese lunar date shown next to the workspace date heading. */
export function formatLunarDate(date: string): string {
  const monthDay = lunarMonthDay(date);
  return monthDay ? `农历${monthDay}` : "";
}
