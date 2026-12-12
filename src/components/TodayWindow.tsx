import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { usePlannedTasks, useSetTaskCompleted, useTasks, useTimeBlocks, useUserScheduleAction } from "../hooks/useData";
import { formatClock, todayStr } from "../lib/time";
import type { TimeBlock } from "../types";
import { CrossWindowRefresh } from "./CrossWindowRefresh";
import { BrandMark } from "./BrandMark";
import { ArrowUpRight, CalendarDays, ListTodo, LogOut, Settings2 } from "lucide-react";
import { Button } from "./ui/Button";

function TodayContent() {
  const [date, setDate] = useState(todayStr);
  const [error, setError] = useState("");
  const client = useQueryClient();
  const blocks = useTimeBlocks(date);
  const planned = usePlannedTasks(date);
  const tasks = useTasks();
  const action = useUserScheduleAction();
  const complete = useSetTaskCompleted();
  useEffect(() => {
    const refresh = () => { setDate(todayStr()); void client.invalidateQueries(); };
    const timer = window.setInterval(() => setDate(todayStr()), 30_000);
    const onFocus = () => refresh();
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") void invoke("hide_today_window"); };
    window.addEventListener("focus", onFocus);
    window.addEventListener("keydown", onKey);
    return () => { clearInterval(timer); window.removeEventListener("focus", onFocus); window.removeEventListener("keydown", onKey); };
  }, [client]);
  async function toggle(block: TimeBlock) {
    try { setError(""); await action.mutateAsync({ type: "complete", blockId: block.id, status: block.status === "completed" ? "planned" : "completed" }); }
    catch (cause) { setError(`操作失败：${String(cause)}`); }
  }
  async function openSettings() {
    try {
      setError("");
      await invoke("open_main_window");
      const channel = new BroadcastChannel("timeweave-navigation");
      channel.postMessage("open-settings");
      channel.close();
    } catch (cause) { setError(`打开设置失败：${String(cause)}`); }
  }
  const items = [...(blocks.data ?? [])].filter((block) => block.status !== "cancelled").sort((a, b) => a.startAt.localeCompare(b.startAt) || a.endAt.localeCompare(b.endAt));
  const plannedItems = (tasks.data ?? []).filter((task) => planned.data?.includes(task.id));
  return <main className="flex h-screen flex-col overflow-hidden rounded-2xl bg-inbox-surface text-ink" aria-label="今日任务">
    <header className="flex items-center gap-3 border-b border-line bg-surface px-5 py-4"><BrandMark size={30} /><div className="min-w-0 flex-1"><h1 className="text-sm font-semibold">今日任务</h1><p className="mt-0.5 text-xs tabular-nums text-ink-muted">{date}</p></div><span className="rounded-full bg-surface-2 px-2 py-1 text-xs tabular-nums text-ink-muted">{items.length + plannedItems.length} 项</span></header>
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
      {error && <p role="alert" className="mb-3 text-sm text-danger">{error}</p>}
      {(blocks.isError || planned.isError || tasks.isError) && <div role="alert" className="mb-3 text-sm text-danger">加载失败 <button className="underline" onClick={() => { void blocks.refetch(); void planned.refetch(); void tasks.refetch(); }}>重试</button></div>}
      <section aria-label="今日日程"><h2 className="mb-2 flex items-center gap-2 px-1 text-xs font-medium text-ink-muted"><CalendarDays size={14} aria-hidden="true" />今日日程 <span className="tabular-nums text-ink-faint">{items.length}</span></h2>
        {blocks.isLoading ? <p className="px-3 py-3 text-sm text-ink-muted">加载中…</p> : !blocks.isError && items.length === 0 ? <p className="rounded-xl bg-surface px-3 py-3 text-sm text-ink-muted ring-1 ring-line/70">今天还没有安排</p> : <div className="overflow-hidden rounded-xl bg-surface ring-1 ring-line/70">{items.map((block) => <div key={block.id} className="flex min-h-12 items-center gap-3 border-b border-line px-3 py-2 last:border-0">
          <input className="h-4 w-4 shrink-0 accent-accent-solid" type="checkbox" aria-label={`${block.status === "completed" ? "恢复" : "完成"}安排 ${block.taskTitle}`} checked={block.status === "completed"} disabled={action.isPending} onChange={() => void toggle(block)} />
          <div className="min-w-0 flex-1"><div className={`truncate text-sm ${block.status === "completed" ? "text-ink-muted line-through" : ""}`} title={block.taskTitle}>{block.taskTitle}</div><div className="mt-0.5 text-xs tabular-nums text-ink-muted">{formatClock(block.startAt)} – {formatClock(block.endAt)}</div></div>
        </div>)}</div>}
      </section>
      <section aria-label="今日待安排"><h2 className="mb-2 flex items-center gap-2 px-1 text-xs font-medium text-ink-muted"><ListTodo size={14} aria-hidden="true" />今日待安排 <span className="tabular-nums text-ink-faint">{plannedItems.length}</span></h2>
        {planned.isLoading || tasks.isLoading ? <p className="px-3 py-3 text-sm text-ink-muted">加载中…</p> : !planned.isError && !tasks.isError && !plannedItems.length ? <p className="rounded-xl bg-surface px-3 py-3 text-sm text-ink-muted ring-1 ring-line/70">今天没有待安排任务</p> : <div className="overflow-hidden rounded-xl bg-surface ring-1 ring-line/70">{plannedItems.map((task) => <label key={task.id} className="flex min-h-12 items-center gap-3 border-b border-line px-3 py-2 text-sm last:border-0"><input className="h-4 w-4 shrink-0 accent-accent-solid" type="checkbox" checked={false} aria-label={`完成任务 ${task.title}`} disabled={complete.isPending} onChange={() => { setError(""); void complete.mutateAsync({ id: task.id, completed: true }).catch((cause) => setError(`操作失败：${String(cause)}`)); }} /><span className="truncate" title={task.title}>{task.title}</span></label>)}</div>}
      </section>
    </div>
    <footer className="flex items-center justify-between border-t border-line bg-surface px-3 py-2"><Button variant="ghost" size="sm" onClick={() => void invoke("open_main_window").catch((cause) => setError(String(cause)))}>打开完整窗口 <ArrowUpRight size={14} aria-hidden="true" /></Button><div className="flex items-center"><Button variant="ghost" size="sm" onClick={() => void openSettings()}><Settings2 size={14} aria-hidden="true" />设置</Button><Button variant="ghost" size="sm" onClick={() => void invoke("quit_application")}><LogOut size={14} aria-hidden="true" />退出</Button></div></footer>
  </main>;
}

const client = new QueryClient();
export default function TodayWindow() { return <QueryClientProvider client={client}><CrossWindowRefresh /><TodayContent /></QueryClientProvider>; }
