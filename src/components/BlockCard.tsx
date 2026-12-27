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
import { ProjectDot } from "./ui/ProjectDot";

const KIND_STYLES: Record<TimeBlockKind, string> = {
  focus: "border-accent/25 bg-focus-block text-focus-block-ink",
  meeting: "border-meeting-block-line/25 bg-meeting-block text-meeting-block-ink",
  interruption: "border-interruption/25 bg-interruption-block text-interruption-block-ink",
  break: "border-break/25 bg-break-block text-break-block-ink",
  routine: "border-line-strong bg-surface-2 text-ink-muted",
};

export function BlockCard({
  spacious = false,
  block,
  description,
  priority,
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
  spacious?: boolean;
  block: TimeBlock;
  description?: string;
  priority?: number;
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
  const priorityLabel = priority === 3 ? "高" : priority === 2 ? "中" : priority === 1 ? "低" : "";
  const showTime = height >= 40;
  const compact = height < 56;
  const roomy = spacious && !compact;
  // Centered notes need clearance on both sides for the 12px resize grip.
  const noteLines = roomy ? Math.floor((height - 76) / 17) : 2 + Math.floor((height - 100) / 17);
  const short = height < 24;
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
              data-short={short || undefined}
              data-roomy={roomy || undefined}
              data-executed={executed || undefined}
              data-block-current={inProgress || undefined}
              tabIndex={0}
              role="group"
              aria-label={`安排：${block.taskTitle}，${projectName ? `项目 ${projectName}，` : ""}${formatClock(block.startAt)} 到 ${formatClock(block.endAt)}。${kindLabel(block.kind)}。${priorityLabel ? `优先级${priorityLabel}。` : ""}按 Enter 或空格打开详情。`}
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
              className={`@container absolute select-none border border-l-4 ${spacious ? "rounded-xl" : "rounded-lg"} ${style} ${dragging ? "z-40 opacity-80 ring-1 ring-accent" : "z-20"} ${
                selected ? "ring-1 ring-accent/70" : ""
              } ${inProgress ? "border-l-accent" : ""} ${executed && !roomy ? "opacity-65" : ""} ${taskCompleted && !(executed && roomy) ? "ring-1 ring-success/45" : ""} group ${onPointerDown ? "cursor-grab active:cursor-grabbing" : "cursor-pointer"} overflow-hidden outline-none transition-[box-shadow,opacity] focus-visible:ring-2 focus-visible:ring-accent`}
              style={{ top, height, width, left }}
            >
              <div className={`flex h-full flex-col px-1 @[100px]:px-2 ${compact ? "justify-center py-0" : roomy ? "justify-center pl-3 @[100px]:pl-4 @[260px]:px-5 py-1.5" : "py-1.5"}`}>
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
                  {projectName && block.project && !compact && (
                    <span data-block-project={block.id} title={projectName} className={`hidden max-w-[30%] shrink-0 items-center gap-1.5 text-ink-muted ${roomy ? "order-last text-xs @[180px]:inline-flex" : "rounded bg-surface/60 px-1 py-0.5 text-[10px] font-medium @[180px]:inline-flex"}`}>
                      {roomy && <ProjectDot id={block.project.id} />}
                      <span className="truncate">{projectName}</span>
                    </span>
                  )}
                  <div data-block-title className={`min-w-0 flex-1 truncate font-semibold leading-tight ${spacious && !compact ? "text-sm" : "text-[13px]"} ${executed || taskCompleted ? "line-through" : ""}`}>
                    {block.taskTitle}
                  </div>
                  {inProgress && !compact && <span className="hidden shrink-0 text-[10px] font-medium @[200px]:inline">进行中</span>}
                  {!compact && priorityLabel && (
                    <span className="hidden shrink-0 items-center gap-1 text-[10px] text-ink-muted @[240px]:inline-flex">
                      <span aria-hidden="true" className={`size-1.5 rounded-full ${priority === 3 ? "bg-danger" : priority === 2 ? "bg-warning" : "bg-success"}`} />
                      {priorityLabel}优先级
                    </span>
                  )}
                  {!showTime && <span aria-hidden="true" className="hidden shrink-0 whitespace-nowrap text-[10px] tabular-nums text-ink-muted @[240px]:inline">{formatClock(block.startAt)}</span>}
                  {!showTime && overdue > 0 && (
                    <MotionItem
                      key="compact-block-overdue"
                      data-block-overdue={block.id}
                      className="hidden max-w-[40%] shrink-0 truncate rounded bg-danger/12 px-1 py-0.5 text-[9px] font-medium text-danger @[150px]:inline"
                    >
                      延期 {formatOverdueDuration(overdue)}
                    </MotionItem>
                  )}
                </div>
                <Presence>
                {showTime && (
                  <MotionItem
                    key="block-footer"
                    {...(dragging ? { layout: false } : {})}
                    className={`flex min-w-0 items-center gap-1 overflow-hidden whitespace-nowrap tabular-nums text-ink-muted ${compact ? "text-[10px] leading-3" : "mt-1 text-[11px] @[190px]:pl-[22px]"} ${roomy ? "@[260px]:text-xs" : ""}`}
                  >
                    <span data-block-time className="shrink-0">
                      {formatClock(block.startAt)}
                      <span className={overdue > 0 ? "hidden @[188px]:inline" : "hidden @[96px]:inline"}> – {formatClock(block.endAt)}</span>
                    </span>
                    {height >= 90 && duration > 0 && (
                      <span className="ml-1 hidden @[240px]:inline">· {formatOverdueDuration(duration)}</span>
                    )}
                    {overdue > 0 && (
                      <span
                        data-block-overdue={block.id}
                        className="ml-auto min-w-0 truncate rounded bg-danger/12 px-1 py-0.5 text-[10px] font-medium text-danger"
                      >
                        延期 {formatOverdueDuration(overdue)}
                      </span>
                    )}
                  </MotionItem>
                )}
                </Presence>
                {height >= 100 && description && !dragging && (
                  <p data-block-description className="mt-2 hidden max-w-xl whitespace-pre-line break-words pl-[22px] text-xs leading-[17px] text-ink-muted @[240px]:line-clamp-2"
                    style={{ WebkitLineClamp: Math.min(5, noteLines) }}>
                    {description}
                  </p>
                )}
              </div>
              <Presence>
              {showTime && !compact && taskCompleted && !executed && (
                <MotionItem key="task-completed" data-block-task-completed={block.id} className="absolute right-1.5 top-1.5 rounded bg-success/15 px-1 py-0.5 text-[9px] font-medium text-success">任务已完成</MotionItem>
              )}
              </Presence>
              {onResizePointerDown && <div
                data-block-resize-handle={block.id}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  onResizePointerDown?.(e);
                }}
                title="拖动调整时长"
                className={`absolute bottom-0 flex ${short ? "right-0 h-1.5 w-6 max-w-[35%]" : `left-1/2 w-14 max-w-full -translate-x-1/2 ${compact ? "h-2" : "h-3"}`} cursor-ns-resize items-end justify-center opacity-0 transition-opacity hover:opacity-100 group-hover:opacity-100`}
              >
                <div className="mb-0.5 h-1 w-8 rounded-full bg-ink/40" />
              </div>}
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
        {onInsert && <ContextMenuItem onSelect={() => { onMenuInteraction?.(); onInsert(); }}>
          <Plus className="h-4 w-4 text-accent" />
          插入日程
        </ContextMenuItem>}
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
