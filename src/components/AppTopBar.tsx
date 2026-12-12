import { useState } from "react";
import { Filter, Search, Settings2, Undo2, PanelLeft, Plus, ArrowUpRight, ChevronLeft, ChevronRight } from "lucide-react";
import { ChevronDown, Calendar, CalendarDays, Columns3, Table2, List, LayoutGrid, Check } from "lucide-react";
import {
  shiftPeriod,
  todayStr,
  type CalendarMode,
} from "../lib/time";
import { formatChord } from "../lib/shortcuts";
import { formatLunarDate } from "../lib/lunarDate";
import { Button } from "./ui/Button";
import { DateInput } from "./ui/FormControls";
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from "./ui/Popover";
import { Select } from "./ui/Select";
import type { ScheduleFilter, ScheduleSort } from "../lib/scheduleView";

export type AppGridMode = CalendarMode;

const workspaceViews = [
  { value: "day", label: "日", icon: Calendar },
  { value: "week", label: "周", icon: Table2 },
  { value: "list", label: "列表", icon: List },
  { value: "3day", label: "3 日", icon: Columns3 },
  { value: "month", label: "月", icon: CalendarDays },
  { value: "quadrant", label: "四象限", icon: LayoutGrid },
] as const;

export function AppTopBar({
  sidebarOpen, onToggleSidebar, onNewSchedule, onOpenReview,
  mode,
  onModeChange,
  onOpenSettings,
  onOpenSearch,
  canUndoScheduleAction,
  undoScheduleActionPending,
  onUndoScheduleAction,
  filter,
  onFilterChange,
  sort,
  onSortChange,
  tags,
  listView,
  onListViewChange,
  quadrantView,
  onQuadrantViewChange,
}: {
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  onNewSchedule: () => void;
  onOpenReview: () => void;
  mode: AppGridMode;
  onModeChange: (mode: AppGridMode) => void;
  onOpenSettings: () => void;
  onOpenSearch: () => void;
  canUndoScheduleAction: boolean;
  undoScheduleActionPending: boolean;
  onUndoScheduleAction: () => void;
  filter: ScheduleFilter;
  onFilterChange: (filter: ScheduleFilter) => void;
  sort: ScheduleSort;
  onSortChange: (sort: ScheduleSort) => void;
  tags: string[];
  listView: boolean;
  onListViewChange: (list: boolean) => void;
  quadrantView: boolean;
  onQuadrantViewChange: (active: boolean) => void;
}) {
  const filtered = filter.completion !== "all" || filter.overdueOnly || filter.tag !== null;
  const currentView = workspaceViews.find(({ value }) => value === (quadrantView ? "quadrant" : listView ? "list" : mode)) ?? workspaceViews[0];
  const ViewIcon = currentView.icon;
  const [showMoreViews, setShowMoreViews] = useState(false);
  function renderView({ value, label, icon: Icon }: typeof workspaceViews[number]) {
    return (
    <PopoverClose key={value} asChild>
      <Button
        type="button"
        variant="ghost"
        aria-pressed={value === currentView.value}
        className="relative h-16 flex-col gap-1 bg-surface-2/70 px-1 text-xs hover:bg-surface-2 aria-pressed:bg-accent/10 aria-pressed:text-accent"
        onClick={() => {
          if (value === "quadrant") onQuadrantViewChange(true);
          else if (value === "list") onListViewChange(true);
          else onModeChange(value);
        }}
      >
        <Icon className="size-[18px]" aria-hidden="true" />
        {label}
        {value === currentView.value && <Check className="absolute right-1.5 top-1.5 size-3" aria-hidden="true" />}
      </Button>
    </PopoverClose>
    );
  }
  return (
    <header data-app-toolbar data-tauri-drag-region className="app-chrome-header flex h-14 shrink-0 items-center justify-between gap-3 border-b border-line bg-surface-2/60 pr-4">
      <div className="flex items-center gap-1">
        <Button variant="ghost" size="iconSm" aria-label={sidebarOpen ? "收起任务侧栏" : "展开任务侧栏"} aria-expanded={sidebarOpen} aria-controls="task-sidebar" onClick={onToggleSidebar} title="显示或隐藏任务侧栏"><PanelLeft className="h-[18px] w-[18px]" strokeWidth={1.6} /></Button>
        <Button variant="ghost" size="sm" className="min-h-10 min-w-10 gap-1.5 px-2.5 text-ink" aria-label="新建日程" onClick={onNewSchedule} title="新建日程">
          <Plus className="h-5 w-5" strokeWidth={1.6} />
          <span className="hidden min-[900px]:inline">新建</span>
        </Button>
        {canUndoScheduleAction && (
          <Button
            variant="ghost"
            size="xs"
            data-schedule-undo-button
            aria-label="撤销上次操作"
            title={`撤销上次操作（${formatChord("mod+z")}）`}
            disabled={undoScheduleActionPending}
            onClick={onUndoScheduleAction}
            className="h-8"
          >
            <Undo2 className="h-3.5 w-3.5" />
            撤销
          </Button>
        )}
      </div>
      <div className="flex min-w-0 items-center justify-end gap-1">
        <Popover onOpenChange={(open) => { if (!open) setShowMoreViews(false); }}>
          <PopoverTrigger asChild>
            <Button type="button" variant="ghost" size="xs" aria-label="展示视图" aria-description={`当前视图：${currentView.label}`} className="w-24 justify-between gap-1 px-2 data-[state=open]:bg-accent/10 data-[state=open]:text-accent">
              <ViewIcon className="size-4" aria-hidden="true" />
              <span>{currentView.label}</span>
              <ChevronDown className="size-3.5" aria-hidden="true" />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" aria-label="选择视图" className="grid w-64 grid-cols-3 gap-2 p-2.5">
            {workspaceViews.slice(0, 3).map(renderView)}
            <Button type="button" variant="ghost" size="xs" className="col-span-3 justify-end" aria-expanded={showMoreViews} aria-controls="additional-workspace-views" onClick={() => setShowMoreViews(!showMoreViews)}>
              更多<ChevronDown className="size-3.5" aria-hidden="true" />
            </Button>
            <div id="additional-workspace-views" className={showMoreViews ? "contents" : "hidden"}>
              {showMoreViews && workspaceViews.slice(3).map(renderView)}
            </div>
          </PopoverContent>
        </Popover>
        <Button variant="ghost" size="iconSm" className="h-10 w-10" aria-label="搜索" title={`搜索（${formatChord("mod+f")}）`} onClick={onOpenSearch}><Search className="h-[18px] w-[18px]" strokeWidth={1.6} /></Button>
        {!quadrantView && <Popover>
          <PopoverTrigger asChild><Button variant="ghost" size="xs" disabled={mode === "month" && !listView} title={mode === "month" && !listView ? "月视图暂不支持筛选" : "筛选日程"} aria-label={filtered ? "筛选日程（已筛选）" : "筛选日程"} className={filtered ? "h-10 w-10 text-accent" : "h-10 w-10"}><Filter className="h-3.5 w-3.5" /><span className="sr-only">{filtered ? "已筛选" : "筛选"}</span></Button></PopoverTrigger>
          <PopoverContent align="end" className="w-64 space-y-3">
            <div className="text-sm font-semibold">日程筛选</div>
            <Select ariaLabel="安排状态" value={filter.completion} onValueChange={(value) => onFilterChange({ ...filter, completion: value as ScheduleFilter["completion"] })} options={[{ value: "all", label: "全部状态" }, { value: "planned", label: "未完成安排" }, { value: "completed", label: "已完成安排" }]} />
            <Select ariaLabel="延期筛选" value={filter.overdueOnly ? "overdue" : "all"} onValueChange={(value) => onFilterChange({ ...filter, overdueOnly: value === "overdue" })} options={[{ value: "all", label: "全部时间" }, { value: "overdue", label: "仅延期" }]} />
            <Select ariaLabel="标签筛选" value={filter.tag ?? "__all__"} onValueChange={(value) => onFilterChange({ ...filter, tag: value === "__all__" ? null : value })} options={[{ value: "__all__", label: "全部标签" }, ...tags.map((tag) => ({ value: tag, label: tag }))]} />
            <Select ariaLabel="列表排序" value={sort} onValueChange={(value) => onSortChange(value as ScheduleSort)} options={[{ value: "time", label: "按时间排序" }, { value: "priority", label: "按优先级排序（列表）" }]} />
            <Button variant="ghost" size="xs" onClick={() => { onFilterChange({ completion: "all", overdueOnly: false, tag: null }); onSortChange("time"); }}>清除筛选和排序</Button>
          </PopoverContent>
        </Popover>}

        <Button variant="ghost" size="iconSm" aria-label="设置" onClick={onOpenSettings} title={`设置（${formatChord("mod+,")}）`}>
          <Settings2 className="h-3.5 w-3.5" />
          <span className="sr-only">设置</span>
        </Button>
        <Button variant="ghost" size="sm" aria-label="回顾" onClick={onOpenReview} className="ml-1"><ArrowUpRight className="h-4 w-4" />回顾</Button>
      </div>
    </header>
  );
}

export function WorkspaceHeading({date,mode,listView,quadrantView,onDateChange,busyDates}: {
  date:string;mode:AppGridMode;listView:boolean;quadrantView:boolean;onDateChange:(date:string)=>void;busyDates?:string[];
}) {
 if (mode === "month" && !listView && !quadrantView) return null;
 const day=new Date(date+"T12:00:00");
 const heading=`${day.getFullYear()}年${day.getMonth()+1}月${day.getDate()}日`;
 const lunarDate = quadrantView ? "" : formatLunarDate(date);
 return <div data-workspace-heading className="flex min-h-24 shrink-0 flex-wrap items-center justify-between gap-3 bg-surface px-5 py-4">
  <div className="min-w-0">{quadrantView ? <h1 className="text-2xl font-semibold tracking-tight">四象限</h1> : <DateInput aria-label="切换日期" value={date} displayValue={heading} busyDates={busyDates} onValueChange={onDateChange} className="max-w-full" triggerClassName="h-auto min-h-10 border-transparent bg-transparent px-0 text-2xl font-semibold tracking-tight shadow-none hover:border-transparent hover:bg-transparent focus:border-transparent" />}
   <div className="mt-0.5 text-xs text-ink-muted">
     {quadrantView ? "按优先级管理未完成任务" : day.toLocaleDateString("zh-CN", { weekday: "long" })}
     {lunarDate && <span> · {lunarDate}</span>}
   </div>
  </div>
  {!quadrantView && <div className="flex shrink-0 items-center">
   <Button variant="ghost" size="iconSm" className="h-10 w-10" aria-label="上一段" onClick={()=>onDateChange(shiftPeriod(date,listView?"day":mode,-1))}><ChevronLeft className="h-4 w-4" /></Button>
   <Button variant="ghost" size="sm" onClick={()=>onDateChange(todayStr())} className={`min-h-10 ${date!==todayStr()?"text-accent":""}`}>今天</Button>
   <Button variant="ghost" size="iconSm" className="h-10 w-10" aria-label="下一段" onClick={()=>onDateChange(shiftPeriod(date,listView?"day":mode,1))}><ChevronRight className="h-4 w-4" /></Button>
  </div>}
 </div>;
}
