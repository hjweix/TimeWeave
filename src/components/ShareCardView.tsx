import { forwardRef, useEffect, useRef, useState, type ReactNode } from "react";
import { toPng } from "html-to-image";
import { save } from "@tauri-apps/plugin-dialog";
import { downloadDir } from "@tauri-apps/api/path";
import type { DailySummary, TimelineItem } from "../types";
import { api } from "../api";
import { formatMinutes } from "../lib/time";
import { BackIcon, ChevronLeftIcon, ChevronRightIcon, ShareIcon } from "./Icons";
import { addDays, formatDateHeading, timeOfMinutes } from "../lib/time";
import daybreak from "../assets/timeweave-daybreak.svg";
import { landscapeCopy, privacyTitle, summaryForShare, type PrivacyMode } from "../lib/share";
import { NightLandscape } from "./NightLandscape";
import { Button } from "./ui/Button";
import { toast } from "sonner";

type Aspect = "3:4" | "9:16";
const styles = [
  { value: "night", label: "一日一画", swatch: "bg-[#112b37] text-[#ffda8f]" },
  { value: "paper", label: "暖纸手账", swatch: "bg-[#f4e5ce] text-[#ac3d28]" },
  { value: "timeline", label: "彩色时间轴", swatch: "bg-[#e6daf5] text-[#4f3380]" },
  { value: "poster", label: "深色数据海报", swatch: "bg-[#192b22] text-[#d7f78a]" },
] as const;
type CardStyle = typeof styles[number]["value"];
const styleKey = "timeweave.share-card-style";

const ASPECT_SIZE: Record<Aspect, { width: number; height: number }> = {
  "3:4": { width: 1200, height: 1600 },
  "9:16": { width: 1080, height: 1920 },
};

export function ShareCardView({
  date,
  onDateChange,
  onBack,
  sharing,
  onSharingChange,
  onOpenWeek,
  selectedItemIds,
  data,
  children,
}: {
  date: string;
  onDateChange: (d: string) => void;
  onBack: () => void;
  sharing: boolean;
  onSharingChange: (sharing: boolean) => void;
  onOpenWeek?: () => void;
  selectedItemIds: string[] | null;
  data: DailySummary | undefined;
  children: (copy: ReturnType<typeof landscapeCopy> | null) => ReactNode;
}) {
  const [legacyPrivacy, setLegacyPrivacy] = useState<PrivacyMode>("full");
  const [nightMode, setNightMode] = useState<{ date: string; privacy: PrivacyMode }>();
  const [aspect, setAspect] = useState<Aspect>("3:4");
  const [cardStyle, setCardStyle] = useState<CardStyle>(() =>
    styles.find(({ value }) => value === localStorage.getItem(styleKey))?.value ?? "paper");
  const [exporting, setExporting] = useState(false);
  const night = cardStyle === "night";
  const privacy = night ? (nightMode?.date === date ? nightMode.privacy : "hidden") : legacyPrivacy;
  const setPrivacy = (value: PrivacyMode) => night ? setNightMode({ date, privacy: value }) : setLegacyPrivacy(value);
  const [previewSpace, setPreviewSpace] = useState({ width: 0, height: 0 });
  const previewRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const node = previewRef.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      setPreviewSpace({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [sharing]);

  const selectionEmpty = !!data?.timeline.length && !selectedItemIds?.length;
  const shareData = data && !selectionEmpty ? summaryForShare(data, selectedItemIds) : null;
  const copy = night && shareData ? landscapeCopy(shareData, privacy) : null;
  const size = ASPECT_SIZE[aspect];
  // ResizeObserver reports the content box, already excluding the preview padding.
  const previewWidth = Math.max(1, Math.min(520, previewSpace.width, previewSpace.height * size.width / size.height));
  const previewHeight = Math.round((previewWidth * size.height) / size.width);

  async function handleExport() {
    if (!cardRef.current || !shareData) return;
    setExporting(true);
    try {
      let directory: string;
      try {
        directory = await downloadDir();
      } catch {
        throw new Error("无法解析下载目录，导出已取消。");
      }
      if (!directory) throw new Error("无法解析下载目录，导出已取消。");
      const dataUrl = await toPng(cardRef.current, {
        width: size.width,
        height: size.height,
        pixelRatio: 1,
      });
      const base64 = dataUrl.split(",")[1] ?? "";
      const fileName = `timeweave-${date}-${cardStyle}-${aspect.replace(":", "x")}.png`;
      const path = await save({
        defaultPath: `${directory.replace(/[\\/]+$/, "")}/${fileName}`,
        filters: [{ name: "PNG", extensions: ["png"] }],
      });
      if (!path) return;
      await api.savePngFile(path, base64);
      toast.success("PNG 已导出", {
        description: (
          <span className="block max-w-[min(70vw,32rem)] break-all text-xs">
            {path}
          </span>
        ),
      });
    } catch (err) {
      console.error("export failed", err);
      toast.error("导出失败", {
        description: err instanceof Error ? err.message : "请重试",
      });
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="@container flex h-full min-w-0 flex-1 flex-col overflow-hidden bg-bg">
      <header className="app-chrome-header flex min-h-14 shrink-0 flex-wrap items-center justify-between gap-y-2 border-b border-line bg-surface py-2 pr-5">
        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={sharing ? () => onSharingChange(false) : onBack}
            className="gap-1"
          >
            <BackIcon className="h-4 w-4" />
            {sharing ? "返回复盘" : "返回"}
          </Button>
          <div className="mx-2 h-4 w-px bg-line" />
          <Button
            variant="ghost"
            size="iconSm"
            aria-label="前一天"
            onClick={() => onDateChange(addDays(date, -1))}
          >
            <ChevronLeftIcon className="h-4 w-4" />
          </Button>
          <span className="text-sm font-medium text-ink">{formatDateHeading(date)}</span>
          <Button
            variant="ghost"
            size="iconSm"
            aria-label="后一天"
            onClick={() => onDateChange(addDays(date, 1))}
          >
            <ChevronRightIcon className="h-4 w-4" />
          </Button>
        </div>

        <div className="flex items-center gap-2">
          {!sharing && onOpenWeek && <Button variant="ghost" size="sm" onClick={onOpenWeek}>周复盘</Button>}
          {sharing ? <Button
            size="sm"
            onClick={handleExport}
            disabled={!shareData || exporting}
            className="gap-1.5"
          >
            <ShareIcon className="h-3.5 w-3.5" />
            {exporting ? "导出中…" : "导出 PNG"}
          </Button> : <Button size="sm" disabled={!data} onClick={() => onSharingChange(true)} className="gap-1.5">
            <ShareIcon className="h-3.5 w-3.5" />
            分享
          </Button>}
        </div>
      </header>
      <div key={sharing ? "share" : "review"} data-review-layout className={`grid min-h-0 flex-1 grid-cols-1 overflow-y-auto ${sharing ? "@[900px]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] @[900px]:overflow-hidden" : ""}`}>
        <section aria-label={sharing ? "分享内容" : "每日回顾"} className={`min-w-0 ${sharing ? "@[900px]:overflow-y-auto" : ""}`}>{children(copy)}</section>
        {sharing && <section aria-label="分享卡预览" className="flex min-h-[540px] min-w-0 flex-col border-t border-line @[900px]:min-h-0 @[900px]:border-l @[900px]:border-t-0">
        <div className="flex flex-wrap justify-center gap-2 border-b border-line bg-surface px-3 py-2">
          <Segmented
            label="隐私模式"
            value={privacy}
            onChange={(v) => setPrivacy(v as PrivacyMode)}
            options={[
              { value: "full", label: "完整" },
              { value: "blur", label: "模糊" },
              { value: "hidden", label: "隐私" },
            ]}
          />
          <Segmented
            label="图片比例"
            value={aspect}
            onChange={(v) => setAspect(v as Aspect)}
            options={[
              { value: "3:4", label: "3:4" },
              { value: "9:16", label: "9:16" },
            ]}
          />
        </div>
      <div role="group" aria-label="分享卡样式" className="flex shrink-0 flex-wrap justify-center gap-2 border-b border-line bg-surface px-3 py-2">
        {styles.map(({ value, label, swatch }) => (
          <Button key={value} size="sm" variant={cardStyle === value ? "outline" : "ghost"}
            aria-pressed={cardStyle === value} disabled={exporting} onClick={() => {
              setCardStyle(value);
              if (value === "night" && !night) setNightMode(undefined);
              localStorage.setItem(styleKey, value);
            }}>
            <span aria-hidden="true" className={`flex h-6 w-[18px] items-center justify-center rounded-sm ${swatch}`}>
              {value === "night" ? "☾" : value === "paper" ? "03" : value === "timeline" ? "▤" : "2h"}
            </span>
            {label}
          </Button>
        ))}
      </div>

      <div ref={previewRef} className="min-h-0 flex-1 overflow-hidden p-4">
        {selectionEmpty && <p role="status" className="py-8 text-center text-sm text-ink-muted">尚未选择分享内容</p>}
        {shareData && (
          <div className="flex h-full items-center justify-center">
            <div className="overflow-hidden rounded-lg shadow-md" style={{ width: previewWidth, height: previewHeight }}>
              <div
                style={{
                  width: size.width,
                  height: size.height,
                  transform: `scale(${previewWidth / size.width})`,
                  transformOrigin: "top left",
                }}
              >
              {cardStyle === "night" ? copy && (
                <div ref={cardRef} data-share-card data-card-style="night"
                  className="flex h-full w-full flex-col" style={{ background: "#112b37", color: "#fff3d7" }}>
                  <div style={{ background: "#102437", padding: "96px 80px 0" }}>
                    <div style={{ fontSize: 34, letterSpacing: 10, color: "#a4d7cb" }}>一日一画</div>
                    <div style={{ fontSize: 92, fontFamily: "Georgia, serif" }}>{copy.date.replace(/-/g, " / ")}</div>
                  </div>
                  <div style={{ height: privacy === "hidden" ? "52%" : "31%" }}>
                    <NightLandscape summary={shareData} abstract={privacy === "hidden"} />
                  </div>
                  <div style={{ padding: "48px 80px 0", fontSize: 46 }}>{copy.totals}</div>
                  <div style={{ padding: "32px 80px", fontSize: 33, color: "#c8e5df" }}>
                    {copy.rows.map((row, i) => <div key={i} className="flex items-center gap-10" style={{ height: 70, borderTop: "1px solid #35505a" }}>
                      <span className="shrink-0 tabular-nums">{row.time}</span><span className="truncate">{row.title}</span>
                    </div>)}
                    {copy.more > 0 && <div>另有 {copy.more} 段安排</div>}
                  </div>
                  <div style={{ marginTop: "auto", padding: "0 80px 64px", fontSize: 30, letterSpacing: 6, color: "#a4d7cb" }}>TimeWeave</div>
                </div>
              ) : <TimelineShareCard ref={cardRef} summary={shareData} privacy={privacy} cardStyle={cardStyle} aspect={aspect} />}
              </div>
            </div>
          </div>
        )}
      </div>
        </section>}
      </div>
    </div>
  );
}

function Segmented({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <div role="group" aria-label={label} className="flex items-center rounded-lg border border-line bg-surface-2 p-1">
      {options.map((o) => (
        <Button
          key={o.value}
          variant={value === o.value ? "outline" : "ghost"}
          size="xs"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className={value === o.value ? "h-7 bg-surface px-2" : "h-7 px-2"}
        >
          {o.label}
        </Button>
      ))}
    </div>
  );
}

const palettes = {
  paper: { ink: "#271b14", muted: "#685748", line: "#a99a86", accent: "#ad3e29",
    background: "repeating-linear-gradient(0deg, #84664206 0 1px, transparent 1px 5px), linear-gradient(145deg, #fbf2e2, #f2e2ca)" },
  timeline: { ink: "#211a37", muted: "#50476b", line: "#9a81bb", accent: "#643db2",
    background: "linear-gradient(145deg, #fcf7eb 0%, #f8f2e7 64%, #eae0f8 100%)" },
  poster: { ink: "#f5f2df", muted: "#c0cdb9", line: "#617561", accent: "#d5f585",
    background: "repeating-radial-gradient(ellipse at 110% 5%, transparent 0 31px, #b5dc721a 32px 33px), linear-gradient(145deg, #172b22, #101a17)" },
};

const TimelineShareCard = forwardRef<
  HTMLDivElement,
  { summary: DailySummary; privacy: PrivacyMode; cardStyle: Exclude<CardStyle, "night">; aspect: Aspect }
>(function TimelineShareCard({ summary, privacy, cardStyle, aspect }, ref) {
  const items = summary.timeline;
  const displayItems = items.slice(0, items.length > 9 ? 8 : 9);
  const overflowCount = items.length - displayItems.length;
  const palette = palettes[cardStyle];
  const paper = cardStyle === "paper";
  const timeline = cardStyle === "timeline";
  const poster = cardStyle === "poster";
  const spacious = displayItems.length <= 3;
  const tall = aspect === "9:16";
  const dateLabel = formatDateHeading(summary.date);
  const paperDateLabel = dateLabel.replace(/月\d+日/, "月 · ");
  const focus = formatMinutes(summary.plannedFocusMinutes);
  const scheduled = String(summary.scheduledItemCount);
  const completion = Math.round(summary.completionRate);

  return (
    <div
      ref={ref}
      data-share-card
      data-card-style={cardStyle}
      className="flex h-full w-full flex-col overflow-hidden"
      style={{
        padding: tall ? "86px 64px" : "64px 72px",
        color: palette.ink,
        background: palette.background,
        fontFamily: paper
          ? 'Georgia,"Songti SC",serif'
          : '"SF Pro Text",-apple-system,"PingFang SC","Microsoft YaHei",sans-serif',
      }}
    >
      <div className="mb-6 flex items-center gap-3 self-end">
        <img src={daybreak} alt="" className="size-10" />
        <span className="text-[26px] font-semibold tracking-tight">TimeWeave</span>
      </div>

      {paper ? (
        <div className="flex items-end justify-between gap-6 border-b pb-6" style={{ borderColor: palette.line }}>
          <div className="leading-[0.78] tracking-[-0.09em]" style={{ color: palette.accent, fontSize: spacious ? 320 : 206 }}>
            {summary.date.slice(8, 10)}
          </div>
          <div className="pb-2 text-right text-[36px]">{paperDateLabel}</div>
        </div>
      ) : (
          <div className="border-b pb-6 text-[76px] font-semibold leading-tight tracking-tight" style={{ borderColor: palette.line }}>
          {dateLabel}
        </div>
      )}

      {poster && (
        <div className="border-b py-6" style={{ borderColor: palette.line }}>
          <div className="text-[30px]" style={{ color: palette.muted }}>计划专注</div>
          <div className="font-semibold leading-none tracking-[-0.07em]" style={{ color: palette.accent, fontSize: spacious ? Math.min(300, 1220 / focus.length) : 140 }}>{focus}</div>
          <div className="mt-5 grid grid-cols-2 gap-6">
            <ShareMetric label="安排项" value={scheduled} color={palette.muted} />
            <ShareMetric label="完成率" value={`${completion}%`} color={palette.muted} />
          </div>
          <div aria-hidden="true" className="mt-5 h-2 overflow-hidden rounded-full" style={{ background: palette.line }}>
            <div className="h-full" style={{ background: palette.accent, width: `${completion}%` }} />
          </div>
        </div>
      )}

      <div className="my-6 flex min-h-0 flex-1 flex-col justify-center">
        {displayItems.length === 0 ? (
          <p className="text-center text-[30px]" style={{ color: palette.muted }}>这一天还没有安排</p>
        ) : (
          <div className={`${spacious ? "flex-1" : ""} ${timeline ? "grid min-h-0 grid-cols-[132px_minmax(0,1fr)] gap-6" : "flex flex-col"}`}>
            {timeline && <ShareTimeRail items={displayItems} date={summary.date} privacy={privacy} />}
            <div className={`flex flex-1 flex-col ${timeline ? "gap-2" : ""}`}>
              {displayItems.map((item) => (
                <CardRow key={item.id} item={item} privacy={privacy} cardStyle={cardStyle} spacious={spacious} />
              ))}
              {overflowCount > 0 && (
                <div className="pt-3 text-[20px]" style={{ color: palette.muted }}>另有 {overflowCount} 项安排未显示</div>
              )}
            </div>
          </div>
        )}
      </div>

      {!poster && (
        <div className="grid grid-cols-3 gap-6 border-t pt-6" style={{ borderColor: palette.line }}>
          <ShareMetric label="计划专注" value={focus} color={palette.muted} />
          <ShareMetric label="安排项" value={scheduled} color={palette.muted} />
          <ShareMetric label="完成率" value={`${completion}%`} color={palette.muted} />
        </div>
      )}
    </div>
  );
});

const kindFills: Record<string, string> = {
  focus: "#d9c6f3", meeting: "#c9d9f4", interruption: "#f1cbbd",
  break: "#c9e5cf", routine: "#efddb1",
};

function ShareTimeRail({ items, date, privacy }: { items: TimelineItem[]; date: string; privacy: PrivacyMode }) {
  const dayStart = Date.parse(date + "T00:00:00Z");
  const minute = (value: string) => (Date.parse(value + "Z") - dayStart) / 60_000;
  const ranges = items.map((item) => ({
    item, start: Math.max(0, minute(item.startAt)), end: Math.min(1440, minute(item.endAt)),
  })).filter(({ start, end }) => end > start);
  if (!ranges.length) return <div />;
  const first = Math.floor(Math.min(...ranges.map(({ start }) => start)) / 60) * 60;
  const last = Math.ceil(Math.max(...ranges.map(({ end }) => end)) / 60) * 60;
  const step = last - first > 600 ? 180 : last - first > 360 ? 120 : 60;
  const position = (value: number) => `${100 * (value - first) / (last - first)}%`;
  const ticks = Array.from({ length: Math.floor((last - first) / step) + 1 }, (_, index) => first + index * step);

  return (
    <div aria-hidden="true" className="relative my-3 min-h-[130px] border-r border-[#8066a2]">
      {ranges.map(({ item, start, end }) => (
        <div key={item.id} className="absolute right-0 w-7 border-y border-[#8066a2]"
          style={{ top: position(start), height: position(first + end - start),
            background: privacy === "hidden" ? "#ddd8e6" : kindFills[item.kind] ?? kindFills.focus }} />
      ))}
      {ticks.map((tick) => (
        <div key={tick} className="absolute left-0 -translate-y-1/2 text-[21px] tabular-nums" style={{ top: position(tick) }}>
          {tick === 1440 ? "24:00" : timeOfMinutes(tick)}
        </div>
      ))}
    </div>
  );
}

function CardRow({ item, privacy, cardStyle, spacious }: {
  item: TimelineItem; privacy: PrivacyMode; cardStyle: Exclude<CardStyle, "night">; spacious: boolean;
}) {
  const palette = palettes[cardStyle];
  const timeline = cardStyle === "timeline";
  const hidden = privacy === "hidden";

  return (
    <div data-share-row className={`flex min-w-0 items-center gap-5 ${timeline ? "rounded-lg px-5" : "border-b"} ${spacious ? "flex-1 py-8" : "py-3"}`}
      style={{
        borderColor: palette.line,
        background: timeline ? hidden ? "#e9e4ee" : kindFills[item.kind] ?? kindFills.focus : undefined,
      }}>
      <span className="shrink-0 whitespace-nowrap text-[25px] font-medium tabular-nums" style={{ color: palette.muted }}>
        {item.startAt.slice(11, 16)}–{item.endAt.slice(11, 16)}
      </span>
      {!hidden && <span aria-hidden="true" data-share-kind-marker className="size-2.5 shrink-0 rounded-full" style={{ background: palette.accent }} />}
      <span className={`line-clamp-2 min-w-0 flex-1 break-words leading-tight ${spacious ? "text-[36px]" : "text-[26px]"}`}>
        {privacyTitle(item, privacy)}
      </span>
    </div>
  );
}

function ShareMetric({ label, value, color }: { label: string; value: string; color: string }) {
  return (
    <div className="min-w-0">
      <div className="text-[24px]" style={{ color }}>{label}</div>
      <div className="mt-1 text-[57px] font-semibold leading-none tabular-nums tracking-tight">{value}</div>
    </div>
  );
}
