import { useRef } from "react";
import { kindLabel } from "../lib/share";
import type { TimeBlock, TimeBlockKind } from "../types";
import { formatClock } from "../lib/time";
import { Check, Circle, Copy, GitMerge, Layers2, Plus, RotateCcw, Trash2 } from "lucide-react";
import { formatOverdueDuration, overdueMinutes } from "../lib/dateTime";
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "./ui/ContextMenu";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/Tooltip";
import { MotionIconSwap, MotionItem, Presence } from "./ui/MotionPresence";

const KIND_STYLES: Record<TimeBlockKind, string> = {
  focus: "border-accent/25 bg-focus-block text-focus-block-ink",
  meeting: "border-meeting-block-line/25 bg-meeting-block text-meeting-block-ink",
  interruption: "border-interruption/25 bg-interruption-block text-interruption-block-ink",
  break: "border-break/25 bg-break-block text-break-block-ink",
  routine: "border-line-strong bg-surface-2 text-ink-muted",
};

export function BlockCard({
  block,
  top,
  height,
  width,
  left,
  selected,
  dragging,
  onPointerDown,
  onResizePointerDown,
  onPointerMove,
  onPointerUp,
  onSelect,
  onClick,
  onToggleCompleted,
  onChangeKind,
  onInsert,
  onCopy,
  onMerge,
  onDelete,
  onDeleteFuture,
  onMenuInteraction,
  now,
}: {
  block: TimeBlock;
  top: number;
  height: number;
  width: string | number;
  left: string | number;
  selected?: boolean;
  dragging?: boolean;
  onPointerDown?: (e: React.PointerEvent) => void;
  onResizePointerDown?: (e: React.PointerEvent) => void;
  onPointerMove?: (e: React.PointerEvent) => void;
  onPointerUp?: (e: React.PointerEvent) => void;
  onSelect?: () => void;
  onClick?: (event: React.MouseEvent<HTMLDivElement>) => void;
  onToggleCompleted?: () => void;
  onChangeKind?: (kind: TimeBlockKind) => void;
  onInsert?: () => void;
  onCopy?: () => void;
  onMerge?: () => void;
  onDelete?: () => void;
  onDeleteFuture?:()=>void;
  onMenuInteraction?: () => void;
  now?: Date;
}) {
  const pendingCopy = useRef<(() => void) | null>(null);
  const style = KIND_STYLES[block.kind] ?? KIND_STYLES.focus;
  const executed = block.status === "completed";
  const taskCompleted = block.taskStatus === "completed";
  const projectName = block.project?.name;
  const showTime = height >= 40;
  const compact = height < 56;
  const start = new Date(block.startAt).getTime();
  const end = new Date(block.endAt).getTime();
  const duration = Math.round((end - start) / 60_000);
  const inProgress = block.status === "planned" && !taskCompleted && !!now
    && start <= now.getTime() && now.getTime() < end;
  const overdue =
    block.status !== "completed" &&
    block.status !== "cancelled" &&
    now
      ? overdueMinutes(block.endAt, now)
      : 0;

  return (
    <ContextMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <ContextMenuTrigger asChild>
            <div
              data-block-card={block.id}
              data-block-current={inProgress || undefined}
              tabIndex={0}
              role="group"
              aria-label={`安排：${block.taskTitle}，${projectName ? `项目 ${projectName}，` : ""}${formatClock(block.startAt)} 到 ${formatClock(block.endAt)}。${kindLabel(block.kind)}。按 Enter 或空格打开详情。`}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onContextMenu={() => {
                onMenuInteraction?.();
                onSelect?.();
              }}
              onClick={(e) => {
                e.stopPropagation();
                onSelect?.();
                onClick?.(e);
              }}
              onKeyDown={(e) => {
                if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
                e.preventDefault();
                onSelect?.();
                onClick?.(e as unknown as React.MouseEvent<HTMLDivElement>);
              }}
              className={`@container absolute select-none rounded-lg border border-l-4 ${style} ${dragging ? "z-40 opacity-80 ring-1 ring-accent" : "z-20"} ${
                selected ? "ring-1 ring-accent/70" : ""
              } ${inProgress ? "border-l-accent" : ""} ${executed ? "opacity-55" : ""} ${taskCompleted ? "ring-1 ring-success/45" : ""} group cursor-grab overflow-hidden outline-none transition-[box-shadow,opacity] focus-visible:ring-2 focus-visible:ring-accent active:cursor-grabbing`}
              style={{ top, height, width, left }}
            >
              <div className={`flex h-full flex-col px-1 @[100px]:px-2 ${compact ? "justify-center py-0" : "py-1.5"}`}>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    data-block-complete-toggle={block.id}
                    aria-label={executed ? "恢复未完成" : ((block.fragmentCount??1)>1?"完成此片段":block.scheduleRuleId?"完成本次":"完成任务")}
                    title={executed ? "恢复未完成" : ((block.fragmentCount??1)>1?"完成此片段":block.scheduleRuleId?"完成本次":"完成任务")}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleCompleted?.();
                    }}
                    onContextMenu={(e) => e.stopPropagation()}
                    className={`relative flex h-4 w-4 shrink-0 items-center justify-center rounded-full outline-none after:absolute after:-inset-3 after:content-[''] transition-[color,background-color,box-shadow] focus-visible:shadow-[0_0_0_3px_var(--ring-accent-16)] ${
                      executed ? "bg-success/15 text-success" : "text-ink-faint hover:bg-surface-2 hover:text-ink-muted"
                    }`}
                  >
                    <MotionIconSwap stateKey={executed ? "completed" : "planned"}>
                      {executed ? <Check className="h-3.5 w-3.5" strokeWidth={2.5} /> : <Circle className="h-3.5 w-3.5" strokeWidth={1.8} />}
                    </MotionIconSwap>
                  </button>
                  {projectName && !compact && (
                    <span data-block-project={block.id} title={projectName} className="max-w-[42%] shrink-0 truncate rounded bg-surface/60 px-1 py-0.5 text-[10px] font-medium text-ink-muted">
                      {projectName}
                    </span>
                  )}
                  <div data-block-title className={`min-w-0 flex-1 truncate text-[13px] font-semibold leading-tight ${executed || taskCompleted ? "line-through" : ""}`}>
                    {block.taskTitle}
                  </div>
                  {inProgress && !compact && <span className="hidden shrink-0 text-[10px] font-medium @[200px]:inline">进行中</span>}
                  {compact && showTime && <span data-block-time className="hidden shrink-0 whitespace-nowrap text-[10px] tabular-nums text-ink-muted @[150px]:inline">{formatClock(block.startAt)} – {formatClock(block.endAt)}</span>}
                  {!showTime && <span aria-hidden="true" className="hidden shrink-0 whitespace-nowrap text-[10px] tabular-nums text-ink-muted @[240px]:inline">{formatClock(block.startAt)}</span>}
                  {compact && overdue > 0 && (
                    <MotionItem
                      key="compact-block-overdue"
                      data-block-overdue={block.id}
                      className="shrink-0 rounded bg-danger/12 px-1 py-0.5 text-[9px] font-medium text-danger"
                    >
                      延期 {formatOverdueDuration(overdue)}
                    </MotionItem>
                  )}
                </div>
                <Presence>
                {!compact && (showTime || overdue > 0) && (
                  <MotionItem
                    key="block-footer"
                    {...(dragging ? { layout: false } : {})}
                    className="mt-1 flex min-w-0 items-center gap-1 overflow-hidden whitespace-nowrap text-[11px] tabular-nums text-ink-muted @[135px]:pl-[22px]"
                  >
                    {showTime && (
                      <>
                        <span className="font-mono">{formatClock(block.startAt)}</span>
                        <span className="text-ink-faint">–</span>
                        <span className="font-mono">{formatClock(block.endAt)}</span>
                        {height >= 90 && duration > 0 && (
                          <span className="ml-1 hidden @[200px]:inline">· {formatOverdueDuration(duration)}</span>
                        )}
                      </>
                    )}
                    {overdue > 0 && (
                      <span
                        data-block-overdue={block.id}
                        className="ml-auto shrink-0 rounded bg-danger/12 px-1 py-0.5 text-[10px] font-medium text-danger"
                      >
                        延期 {formatOverdueDuration(overdue)}
                      </span>
                    )}
                  </MotionItem>
                )}
                </Presence>
              </div>
              <Presence>
              {showTime && !compact && taskCompleted && !executed && (
                <MotionItem key="task-completed" data-block-task-completed={block.id} className="absolute right-1.5 top-1.5 rounded bg-success/15 px-1 py-0.5 text-[9px] font-medium text-success">任务已完成</MotionItem>
              )}
              </Presence>
              <div
                data-block-resize-handle={block.id}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  onResizePointerDown?.(e);
                }}
                title="拖动调整时长"
                className={`absolute bottom-0 left-1/2 flex w-14 max-w-full -translate-x-1/2 ${compact ? "h-2" : "h-3"} cursor-ns-resize items-end justify-center opacity-0 transition-opacity hover:opacity-100 group-hover:opacity-100`}
              >
                <div className="mb-0.5 h-1 w-8 rounded-full bg-ink/40" />
              </div>
            </div>
          </ContextMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>
          <div className="font-medium">{block.taskTitle}</div>
          {projectName && <div className="max-w-64 truncate opacity-75">项目：{projectName}</div>}
          <div className="tabular-nums opacity-75">{formatClock(block.startAt)} – {formatClock(block.endAt)} · {kindLabel(block.kind)}</div>
          {inProgress && <div>进行中</div>}
        </TooltipContent>
      </Tooltip>
      <ContextMenuContent
        onPointerDownCapture={() => onMenuInteraction?.()}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const copy = pendingCopy.current;
          pendingCopy.current = null;
          copy?.();
        }}
      >
        <ContextMenuItem onSelect={() => { onMenuInteraction?.(); onToggleCompleted?.(); }}>
          {executed ? <RotateCcw className="h-4 w-4 text-ink-faint" /> : <Check className="h-4 w-4 text-success" />}
          {executed ? "恢复未完成" : ((block.fragmentCount??1)>1?"完成此片段":block.scheduleRuleId?"完成本次":"完成任务")}
        </ContextMenuItem>

        {onCopy && <ContextMenuItem onSelect={() => {
          onMenuInteraction?.();
          // Open the form after the menu releases its focus scope.
          pendingCopy.current = onCopy;
        }}>
          <Copy className="h-4 w-4 text-ink-faint" />
          复制
        </ContextMenuItem>}
        <ContextMenuSeparator />
        <ContextMenuSub>
          <ContextMenuSubTrigger>
            <Layers2 className="h-4 w-4 text-ink-faint" />
            修改类型
          </ContextMenuSubTrigger>
          <ContextMenuSubContent>
            {(Object.keys(KIND_STYLES) as TimeBlockKind[]).map((kind) => (
              <ContextMenuCheckboxItem key={kind} checked={block.kind === kind} onSelect={() => { onMenuInteraction?.(); onChangeKind?.(kind); }}>
                {{ focus: "专注", meeting: "会议", interruption: "中断", break: "休息", routine: "日常" }[kind]}
              </ContextMenuCheckboxItem>
            ))}
          </ContextMenuSubContent>
        </ContextMenuSub>
        <ContextMenuItem onSelect={() => { onMenuInteraction?.(); onInsert?.(); }}>
          <Plus className="h-4 w-4 text-accent" />
          插入日程
        </ContextMenuItem>
        {block.splitGroupId && (
          <ContextMenuItem disabled={!block.splitMergeAvailable} title={block.splitMergeReason ?? undefined} onSelect={() => { onMenuInteraction?.(); onMerge?.(); }}>
            <GitMerge className="h-4 w-4 text-ink-faint" />
            重新合并原计划
          </ContextMenuItem>
        )}
        <ContextMenuSeparator />
        {block.scheduleRuleId ? <ContextMenuSub><ContextMenuSubTrigger><Trash2 className="h-4 w-4 text-danger" />删除重复任务</ContextMenuSubTrigger><ContextMenuSubContent><ContextMenuItem danger onSelect={()=>onDelete?.()}>仅本次</ContextMenuItem><ContextMenuItem danger onSelect={()=>onDeleteFuture?.()}>本次及以后</ContextMenuItem></ContextMenuSubContent></ContextMenuSub> : <ContextMenuItem danger onSelect={() => { onMenuInteraction?.(); onDelete?.(); }}><Trash2 className="h-4 w-4" />移除此时间</ContextMenuItem>}

      </ContextMenuContent>
    </ContextMenu>
  );
}
