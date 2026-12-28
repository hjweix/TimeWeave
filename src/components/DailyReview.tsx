import { useEffect, useMemo, useRef, useState } from "react";
import { useApplyAgentSchedule, useDailySummary, usePrepareAgentSchedule, useTimeBlocks, useUndoAgentSchedule } from "../hooks/useData";
import { formatMinutes } from "../lib/time";
import { addDays, formatDateHeading, todayStr } from "../lib/time";
import { Button } from "./ui/Button";
import { MotionItem, Presence } from "./ui/MotionPresence";
import { kindLabel } from "../lib/share";
import { ShareCardView } from "./ShareCardView";
import { NightLandscape } from "./NightLandscape";
import { QueryErrorState } from "./ui/QueryErrorState";
import { ViewStatus } from "./ui/ViewStatus";
import { save } from "@tauri-apps/plugin-dialog";
import { downloadDir } from "@tauri-apps/api/path";
import { toast } from "sonner";
import { dailyLogMarkdown, landscapeMarkdown } from "../lib/dailyLog";
import { invoke } from "@tauri-apps/api/core";
import type { AgentScheduleChange, TimelineItem } from "../types";
import { api } from "../api";
import { Dialog, DialogDescription, DialogTitle } from "./ui/Dialog";
import { WeeklyReview } from "./WeeklyReview";
import { TomorrowPlanner, toTomorrowChanges } from "./TomorrowPlanner";
import {
  collectTomorrowSources,
  planTomorrow,
  sameMoves,
  type TomorrowMode,
  type TomorrowRange,
} from "../lib/tomorrowSlots";

function UnfinishedArrangements({ timeline, date }: { timeline: TimelineItem[]; date: string }) {
  const [selected, setSelected] = useState<string[]>([]);
  const [offset, setOffset] = useState("1");
  const [preview, setPreview] = useState(false);
  const [operationId, setOperationId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const prepare = usePrepareAgentSchedule();
  const apply = useApplyAgentSchedule();
  const undo = useUndoAgentSchedule();
  const busy = prepare.isPending || apply.isPending || undo.isPending;
  const targetDate = addDays(date, 1);
  const todayBlocks = useTimeBlocks(date);
  const targetBlocks = useTimeBlocks(targetDate);
  const byInstance = new Map<string, TimelineItem[]>();
  for (const item of timeline) {
    if (item.status !== "planned" || (item.instanceStatus && item.instanceStatus !== "pending")) continue;
    const id = item.instanceId ?? item.taskId;
    const items = byInstance.get(id);
    if (items) items.push(item);
    else byInstance.set(id, [item]);
  }
  // The planner needs the full fragments to tell plain work from repeated or
  // split work, which the review summary does not carry.
  const sources = useMemo(
    () => collectTomorrowSources(todayBlocks.data ?? [], date),
    [todayBlocks.data, date],
  );

  const days = Number(offset);
  const shift = (stamp: string) => addDays(stamp.slice(0, 10), days) + stamp.slice(10);
  const itemsToMove = selected.flatMap((id) => byInstance.get(id) ?? []);
  const valid = Number.isInteger(days) && days >= 1 && days <= 365 && itemsToMove.length > 0 && itemsToMove.length <= 40;
  // Today's review can look at tomorrow's free time. Other days keep the
  // plain shift that ships with the review.
  const plannerReady = date === todayStr() && days === 1;

  async function confirmTomorrow(changes: AgentScheduleChange[], context: { mode: TomorrowMode; range: TomorrowRange }) {
    if (busy || !changes.length) return;
    setError("");
    let proposalId: string | undefined;
    try {
      proposalId = (await prepare.mutateAsync(changes)).id;
      // Re-read both days after the proposal so a new meeting or a finished
      // task cannot slip into the batch unnoticed.
      const [freshToday, freshTarget] = await Promise.all([
        api.getTimeBlocksForDay(date),
        api.getTimeBlocksForDay(targetDate),
      ]);
      const freshPlans = planTomorrow({
        sources: collectTomorrowSources(freshToday, date),
        targetDate,
        targetBlocks: freshTarget,
        selected: new Set(selected),
        range: context.range,
        mode: context.mode,
      });
      const freshChanges = toTomorrowChanges(freshPlans, targetDate);
      if (!sameMoves(freshChanges, changes)) {
        throw new Error("明天的安排已变化，请重新预览。");
      }
      const result = await apply.mutateAsync(proposalId);
      setOperationId(result.id);
      setSelected([]);
      setPreview(false);
    } catch (cause) {
      if (proposalId) void api.cancelAgentSchedule(proposalId).catch(() => undefined);
      setError(cause instanceof Error ? cause.message : "顺延失败，请重新预览。");
    }
  }

  async function confirm() {
    if (!valid || busy) return;
    setError("");
    let proposalId: string | undefined;
    try {
      const latest = new Map((await api.getDailySummary(date)).timeline.map((item) => [item.id, item]));
      if (itemsToMove.some((item) => {
        const current = latest.get(item.id);
        return current?.status !== "planned" || current.instanceStatus !== item.instanceStatus
          || current.startAt !== item.startAt || current.endAt !== item.endAt;
      })) {
        throw new Error("所选安排已变化，请刷新复盘后重试。");
      }
      const changes: AgentScheduleChange[] = itemsToMove.map((item) => ({
        type: "move", blockId: item.id, newStart: shift(item.startAt), newEnd: shift(item.endAt),
      }));
      proposalId = (await prepare.mutateAsync(changes)).id;
      const result = await apply.mutateAsync(proposalId);
      setOperationId(result.id);
      setSelected([]);
      setPreview(false);
    } catch (cause) {
      if (proposalId) void api.cancelAgentSchedule(proposalId).catch(() => undefined);
      setError(cause instanceof Error ? cause.message : "顺延失败，请刷新复盘后重试。");
    }
  }

  if (!byInstance.size && !operationId) return null;
  return (
    <section aria-labelledby="daily-review-unfinished-heading" className="mb-6">
      <h2 id="daily-review-unfinished-heading" className="mb-3 text-base font-semibold text-ink">
        未完成安排 <span className="ml-1 text-xs font-normal tabular-nums text-ink-muted">{byInstance.size} 项</span>
      </h2>
      <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
        {[...byInstance].map(([id, items]) => (
          <li key={id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-2.5">
            <label className="flex min-w-28 flex-1 items-center gap-2 break-words text-sm text-ink">
              <input type="checkbox" checked={selected.includes(id)} disabled={busy}
                onChange={() => setSelected((previous) => previous.includes(id) ? previous.filter((key) => key !== id) : [...previous, id])} />
              {items[0].taskTitle}
            </label>
            <span className="text-xs tabular-nums text-ink-muted">
              {items.map((item) => `${item.startAt.slice(11, 16)}–${item.endAt.slice(11, 16)}`).join(" · ")}
            </span>
          </li>
        ))}
      </ul>
      {byInstance.size > 0 && <div className="mt-3 flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-sm">顺延天数
          <input type="number" min={1} max={365} value={offset} disabled={busy}
            onChange={(event) => setOffset(event.target.value)} className="w-20 rounded-md border border-line bg-surface px-2 py-1" />
        </label>
        <Button size="sm" disabled={!valid || busy} onClick={() => { setError(""); setPreview(true); }}>
          {plannerReady ? "安排到明天" : "预览顺延"}
        </Button>
        {itemsToMove.length > 40 && <span className="text-xs text-danger">每次最多顺延 40 个时间片段。</span>}
      </div>}
      {operationId && <div className="mt-2 flex items-center gap-2 text-sm" role="status">
        安排已顺延
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => {
          setError("");
          void undo.mutateAsync(operationId).then(() => setOperationId(null)).catch((cause) => {
            setError(cause instanceof Error ? cause.message : "撤销失败，请检查安排是否已被修改。");
          });
        }}>撤销顺延</Button>
      </div>}
      {!preview && error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
      {plannerReady && (
        <TomorrowPlanner
          open={preview}
          targetDate={targetDate}
          sources={sources}
          targetBlocks={targetBlocks.data ?? []}
          readError={targetBlocks.isError
            ? "读取明天的安排失败，暂时无法给出方案。"
            : todayBlocks.isError
              ? "读取今天的安排失败，暂时无法给出方案。"
              : ""}
          onRetry={() => { void targetBlocks.refetch(); void todayBlocks.refetch(); }}
          selected={selected}
          onToggle={(instanceId) => setSelected((previous) => previous.includes(instanceId)
            ? previous.filter((key) => key !== instanceId)
            : [...previous, instanceId])}
          onClose={() => setPreview(false)}
          onConfirm={(changes, context) => void confirmTomorrow(changes, context)}
          busy={busy}
          error={error}
        />
      )}
      {!plannerReady && <Dialog open={preview} onOpenChange={(open) => { if (!busy) setPreview(open); }} className="h-auto max-h-[75dvh] w-[min(520px,calc(100vw-32px))]">
        <header className="border-b border-line p-4">
          <DialogTitle className="font-semibold">确认顺延</DialogTitle>
          <DialogDescription className="mt-1 text-sm text-ink-muted">
            将 {date} 所选的未完成片段顺延 {days} 天，保留原时段。允许与现有安排重叠。
          </DialogDescription>
        </header>
        <ul className="min-h-0 overflow-y-auto p-4 text-sm">
          {valid && itemsToMove.map((item) => <li key={item.id} className="py-1">
            {item.taskTitle} · {shift(item.startAt).slice(0, 16).replace("T", " ")} – {shift(item.endAt).slice(0, 16).replace("T", " ")}
          </li>)}
        </ul>
        {error && <p role="alert" className="px-4 text-sm text-danger">{error}</p>}
        <footer className="flex justify-end gap-2 border-t border-line p-4">
          <Button variant="ghost" disabled={busy} onClick={() => setPreview(false)}>取消</Button>
          <Button disabled={busy || !valid} onClick={() => void confirm()}>确认顺延</Button>
        </footer>
      </Dialog>
      }
    </section>
  );
}

export function DailyReview({
  date,
  onDateChange,
  onBack,
}: {
  date: string;
  onDateChange: (d: string) => void;
  onBack: () => void;
}) {
  const summary = useDailySummary(date);
  const data = summary.data?.date === date && !summary.isError ? summary.data : undefined;
  const [selectedItemIds, setSelectedItemIds] = useState<string[]>([]);
  const selectionDate = useRef<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [weekly, setWeekly] = useState(false);

  useEffect(() => {
    if (!data || data.date !== date) return;
    const availableIds = new Set(data.timeline.map((item) => item.id));
    if (selectionDate.current !== date) {
      selectionDate.current = date;
      setSelectedItemIds([...availableIds]);
      return;
    }
    setSelectedItemIds((current) => current.filter((id) => availableIds.has(id)));
  }, [date, data?.date, data?.timeline]);

  const allSelected = !!data?.timeline.length && selectedItemIds.length === data.timeline.length;

  async function exportMarkdown(copy: Parameters<typeof landscapeMarkdown>[0] | null) {
    if (!data || selectedItemIds.length === 0 || exporting) return;
    setExporting(true);
    try {
      const directory = await downloadDir();
      const path = await save({
        defaultPath: `${directory.replace(/[\\/]+$/, "")}/timeweave-daily-log-${date}.md`,
        filters: [{ name: "Markdown", extensions: ["md"] }],
      });
      if (!path) return;
      const selected = new Set(selectedItemIds);
      const markdown = copy ? landscapeMarkdown(copy) : dailyLogMarkdown(date, data.timeline.filter((item) => selected.has(item.id)));
      await invoke("save_markdown_file", { path, content: markdown });
      toast.success("Markdown 已导出", { description: path });
    } catch (error) {
      toast.error("导出失败", { description: error instanceof Error ? error.message : "请重试" });
    } finally {
      setExporting(false);
    }
  }

  function toggleItem(id: string) {
    setSelectedItemIds((current) => current.includes(id) ? current.filter((itemId) => itemId !== id) : [...current, id]);
  }

  if (weekly) return <WeeklyReview date={date} onDateChange={onDateChange} onBack={() => setWeekly(false)}
    onOpenDay={(day) => { onDateChange(day); setWeekly(false); }} />;

  return (
    <ShareCardView date={date} onDateChange={onDateChange} onBack={onBack} data={data}
      sharing={sharing} onSharingChange={setSharing}
      onOpenWeek={() => setWeekly(true)}
      selectedItemIds={selectionDate.current === date ? selectedItemIds : null}>
      {copy => <div>
        {summary.isError ? (
          <QueryErrorState
            message="复盘数据暂时无法加载。"
            isRetrying={summary.isFetching}
            onRetry={() => summary.refetch()}
          />
        ) : summary.isLoading ? (
          <ViewStatus loading className="min-h-40">加载中…</ViewStatus>
        ) : !data ? (
          <ViewStatus className="min-h-40">暂无数据</ViewStatus>
        ) : (
          <div className={`mx-auto max-w-3xl px-5 py-5 ${sharing ? "@[1100px]:px-8" : "sm:px-8 sm:py-7"}`}>
            {!sharing && <>
            <div className="mb-3">
              <div className="text-xs font-semibold uppercase tracking-[0.2em] text-ink-faint">
                每日复盘
              </div>
              <div className="mt-2 flex items-end justify-between">
                <div>
                  <h1 className="text-2xl font-semibold tracking-tight text-ink [text-wrap:balance]">
                    {formatDateHeading(date)}
                  </h1>
                  <div className="mt-1 text-sm text-ink-muted">{data.insight}</div>
                </div>
              </div>
            </div>

            <figure className="mb-4 overflow-hidden rounded-2xl bg-[#112b37] text-[#d0e5df]">
              <div className="h-40 [@media(max-height:680px)]:h-32"><NightLandscape summary={data} /></div>
              <div aria-hidden="true" className="relative flex justify-between px-3 pb-2 text-[10px] tabular-nums opacity-75">
                <span>00</span>
                {["06","12","18"].map((hour,i) => <span key={hour} className="absolute -translate-x-1/2" style={{left: (i+1)*25+"%"}}>{hour}</span>)}
                <span>24</span>
              </div>
              <figcaption className="flex flex-wrap justify-between gap-2 border-t border-white/10 px-4 py-3 text-xs tabular-nums">
                <span>一日一画 · {data.scheduledItemCount ? "逐项合计 " + formatMinutes(data.scheduledDurationMinutes) : "空白日"}</span>
                {data.scheduledItemCount > 0 && <span className="flex gap-4">
                  <span className="text-[#86d4c5]">● 未完成</span>
                  <span className="text-[#ffda8f]">● 已完成</span>
                </span>}
              </figcaption>
            </figure>
            <section
              data-completion-summary
              aria-labelledby="daily-review-completion-heading"
              className="mb-4 rounded-xl bg-surface-2/55 px-4 py-3"
            >
              <h2
                id="daily-review-completion-heading"
                className="text-xs font-medium text-ink-muted"
              >
                完成情况
              </h2>
              <dl className="mt-2 grid grid-cols-3 gap-x-4">
                <div>
                  <dt className="text-xs text-ink-muted">任务数</dt>
                  <dd className="mt-0.5 text-lg font-semibold tabular-nums text-ink">
                    {data.scheduledItemCount}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-ink-muted">已完成任务</dt>
                  <dd className="mt-0.5 text-lg font-semibold tabular-nums text-ink">
                    {data.completedItemCount}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-ink-muted">任务完成率</dt>
                  <dd className="mt-0.5 text-lg font-semibold tabular-nums text-ink">
                    {Math.round(data.completionRate)}%
                  </dd>
                </div>
              </dl>
            </section>

            <section
              data-schedule-details
              aria-labelledby="daily-review-details-heading"
              className="mb-4 border-t border-line/70 pt-3"
            >
              <h2
                id="daily-review-details-heading"
                className="text-xs font-medium text-ink-muted"
              >
                安排细节
              </h2>
              <dl className="mt-2 grid grid-cols-3 gap-x-4">
                <div>
                  <dt className="text-[11px] text-ink-faint">计划专注</dt>
                  <dd className="mt-0.5 text-sm font-medium tabular-nums text-ink-muted">
                    {formatMinutes(data.plannedFocusMinutes)}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-ink-faint">计划中断</dt>
                  <dd className="mt-0.5 text-sm font-medium tabular-nums text-ink-muted">
                    {formatMinutes(data.plannedInterruptionMinutes)}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-ink-faint">最长计划专注</dt>
                  <dd className="mt-0.5 text-sm font-medium tabular-nums text-ink-muted">
                    {formatMinutes(data.longestPlannedFocusMinutes)}
                  </dd>
                </div>
              </dl>
            </section>
            </>}

            {sharing ? <div>
              <div className="mb-3 flex items-center justify-between gap-2 flex-wrap">
                <h1 className="text-lg font-semibold text-ink">选择分享内容</h1>
                {data.timeline.length > 0 && (
                  <div className="flex items-center gap-1">
                    <span className="mr-1 text-[11px] text-ink-muted">已选 {selectedItemIds.length}/{data.timeline.length} 项</span>
                    <Button type="button" variant="ghost" size="xs" onClick={() => setSelectedItemIds(data.timeline.map((item) => item.id))} disabled={allSelected}>
                      全选
                    </Button>
                    <Button type="button" variant="ghost" size="xs" onClick={() => setSelectedItemIds([])} disabled={selectedItemIds.length === 0}>
                      清空
                    </Button>
                    <Button type="button" size="xs" onClick={() => void exportMarkdown(copy)} disabled={selectedItemIds.length === 0 || exporting}>
                      {exporting ? "导出中…" : "导出 MD"}
                    </Button>
                  </div>
                )}
              </div>
              {selectedItemIds.length > 0 && <div className="mb-3 space-y-1 text-xs leading-5 text-ink-muted">
                {copy ? <>
                  <p>{copy.rows.length ? "图片和 MD 均显示时段，最多列出前 7 段。私密标题始终隐藏。" : "图片和 MD 仅展示日期和汇总，山形不对应真实时段。"}</p>
                  <p>分享时长按所选安排计算，重叠时段只算一次。</p>
                </> : <p>导出包含所选任务的真实标题，保存为本机明文文件。</p>}
              </div>}
              {data.timeline.length > 0 && selectedItemIds.length === 0 && <p className="mb-2 text-[11px] text-ink-muted">至少选择一项安排</p>}
              {data.timeline.length === 0 ? (
                <div className="notebook-card rounded-xl p-6 text-sm text-ink-faint">
                  这一天还没有安排任何时间块。
                </div>
              ) : (
                <div className="notebook-card overflow-hidden rounded-xl">
                  <Presence>
                  {data.timeline.map((item) => (
                    <MotionItem
                      key={item.id}
                    >
                    <button
                      type="button"
                      role="checkbox"
                      aria-label={`加入分享卡：${item.taskTitle}，${item.startAt.slice(11, 16)}–${item.endAt.slice(11, 16)}`}
                      aria-checked={selectedItemIds.includes(item.id)}
                      onClick={() => toggleItem(item.id)}
                    className={`grid w-full grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 border-b border-line/60 px-4 py-3 text-left outline-none transition-colors hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent ${selectedItemIds.includes(item.id) ? "" : "bg-surface-2/50"}`}
                    >
                      <span className="min-w-0 break-words text-sm font-medium text-ink">
                        {item.taskTitle}
                      </span>
                      <span className="col-start-1 row-start-2 text-xs tabular-nums text-ink-muted">
                        {item.startAt.slice(11, 16)}–{item.endAt.slice(11, 16)} · {kindLabel(item.kind)}
                      </span>
                      <span aria-hidden="true" className={`col-start-2 row-span-2 row-start-1 rounded-full border px-2 py-0.5 text-[11px] ${selectedItemIds.includes(item.id) ? "border-transparent bg-break-block text-break-block-ink" : "border-line text-ink-muted"}`}>
                        {selectedItemIds.includes(item.id) ? "已加入" : "加入"}
                      </span>
                    </button>
                    </MotionItem>
                  ))}
                  </Presence>
                </div>
              )}
            </div> : (<>
              <UnfinishedArrangements key={date} timeline={data.timeline} date={date} />
              <section aria-labelledby="daily-review-timeline-heading">
                <h2 id="daily-review-timeline-heading" className="mb-3 text-base font-semibold text-ink">当天安排</h2>
                {data.timeline.length ? (
                  <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
                    {data.timeline.map((item) => {
                      const complete = item.status === "completed";
                      return (
                        <li key={item.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
                          <span className="w-24 shrink-0 text-xs tabular-nums text-ink-muted">{item.startAt.slice(11, 16)}–{item.endAt.slice(11, 16)}</span>
                          <span className="min-w-28 flex-1 break-words text-sm text-ink">{item.taskTitle}</span>
                          <span className="text-xs text-ink-muted">{kindLabel(item.kind)}</span>
                          <span className={`rounded-full px-2 py-0.5 text-xs ${complete ? "bg-success/10 text-success" : "bg-surface-2 text-ink-muted"}`}>
                            {complete ? "已完成" : item.status === "cancelled" ? "已取消" : "未完成"}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                ) : <p className="rounded-xl border border-line bg-surface p-5 text-sm text-ink-muted">这一天还没有安排任何时间块。</p>}
              </section>
            </>)}
          </div>
        )}
      </div>}
    </ShareCardView>
  );
}
