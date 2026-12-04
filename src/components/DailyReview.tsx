import { useEffect, useRef, useState } from "react";
import { useDailySummary } from "../hooks/useData";
import { formatMinutes } from "../lib/time";
import { formatDateHeading } from "../lib/time";
import { Button } from "./ui/Button";
import { MotionItem, Presence } from "./ui/MotionPresence";
import { kindLabel } from "../lib/share";
import { ShareCardView } from "./ShareCardView";
import { QueryErrorState } from "./ui/QueryErrorState";
import { save } from "@tauri-apps/plugin-dialog";
import { downloadDir } from "@tauri-apps/api/path";
import { toast } from "sonner";
import { dailyLogMarkdown } from "../lib/dailyLog";
import { invoke } from "@tauri-apps/api/core";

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

  async function exportMarkdown() {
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
      const markdown = dailyLogMarkdown(date, data.timeline.filter((item) => selected.has(item.id)));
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

  return (
    <ShareCardView date={date} onDateChange={onDateChange} onBack={onBack} data={data}
      selectedItemIds={selectionDate.current === date ? selectedItemIds : null}>
      <div>
        {summary.isError ? (
          <QueryErrorState
            message="复盘数据暂时无法加载。"
            isRetrying={summary.isFetching}
            onRetry={() => summary.refetch()}
          />
        ) : summary.isLoading ? (
          <div className="p-10 text-sm text-ink-faint">加载中…</div>
        ) : !data ? (
          <div className="p-10 text-sm text-ink-faint">暂无数据</div>
        ) : (
          <div className="mx-auto max-w-2xl px-5 py-5">
            <div className="mb-3">
              <div className="text-xs font-semibold uppercase tracking-[0.2em] text-ink-faint">
                每日复盘
              </div>
              <div className="mt-2 flex items-end justify-between">
                <div>
                  <div className="text-2xl font-semibold tracking-tight text-ink [text-wrap:balance]">
                    {formatDateHeading(date)}
                  </div>
                  <div className="mt-1 text-sm text-ink-muted">{data.insight}</div>
                </div>
              </div>
            </div>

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

            <div className="mt-4">
              <div className="mb-3 flex items-center justify-between gap-2 flex-wrap">
                <div className="text-xs font-semibold uppercase tracking-[0.14em] text-ink-faint">
                  时间轴
                </div>
                <div className="mt-1 text-xs text-ink-muted">勾选要导出的安排</div>
                {data.timeline.length > 0 && (
                  <div className="flex items-center gap-1">
                    <span className="mr-1 text-[11px] text-ink-muted">已选 {selectedItemIds.length}/{data.timeline.length} 项</span>
                    <Button type="button" variant="ghost" size="xs" onClick={() => setSelectedItemIds(data.timeline.map((item) => item.id))} disabled={allSelected}>
                      全选
                    </Button>
                    <Button type="button" variant="ghost" size="xs" onClick={() => setSelectedItemIds([])} disabled={selectedItemIds.length === 0}>
                      清空
                    </Button>
                    <Button type="button" size="xs" onClick={() => void exportMarkdown()} disabled={selectedItemIds.length === 0 || exporting}>
                      {exporting ? "导出中…" : "导出 MD"}
                    </Button>
                  </div>
                )}
              </div>
              {data.timeline.length > 0 && <p className="mb-2 text-[11px] text-ink-faint">导出包含所选任务的真实标题，保存为本机明文文件。</p>}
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
                      className={`flex w-full items-center gap-3 border-b border-line/60 px-4 py-2.5 text-left outline-none transition-[background-color,opacity] last:border-0 focus-visible:bg-surface-2 ${selectedItemIds.includes(item.id) ? "" : "opacity-45"}`}
                    >
                      <span className="w-24 shrink-0 font-mono text-xs text-ink-muted">
                        {item.startAt.slice(11, 16)}–{item.endAt.slice(11, 16)}
                      </span>
                      <span className="flex h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
                      <span className="min-w-0 flex-1 truncate text-sm text-ink">
                        {item.taskTitle}
                      </span>
                      <span className="shrink-0 text-xs text-ink-faint">{kindLabel(item.kind)}</span>
                      <span aria-hidden="true" className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] ${selectedItemIds.includes(item.id) ? "border-accent/20 bg-accent/10 text-accent-strong" : "border-line text-ink-muted"}`}>
                        {selectedItemIds.includes(item.id) ? "已加入" : "加入"}
                      </span>
                    </button>
                    </MotionItem>
                  ))}
                  </Presence>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </ShareCardView>
  );
}
