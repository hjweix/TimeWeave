import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Search, X } from "lucide-react";
import { api } from "../api";
import { qk } from "../hooks/useData";
import type { Task, TimeBlock } from "../types";
import { formatClock } from "../lib/time";
import { Dialog, DialogTitle, DialogDescription } from "./ui/Dialog";
import { Button } from "./ui/Button";
import { clearRecentTasks, clearSearchHistory, recentTasks, rememberSearch, searchHistory } from "../lib/searchHistory";

function Highlighted({ text, keyword }: { text: string; keyword: string }) {
  const query = keyword.trim();
  if (!query) return <>{text}</>;
  const index = text.toLowerCase().indexOf(query.toLowerCase());
  if (index < 0) return <>{text}</>;
  return <>
    {text.slice(0, index)}
    <mark className="rounded bg-accent/20 px-0.5 text-ink">{text.slice(index, index + query.length)}</mark>
    {text.slice(index + query.length)}
  </>;
}

type Result = Pick<TimeBlock, "id" | "taskTitle" | "startAt" | "endAt" | "status">;
export function ScheduleSearch({ open, onOpenChange, onSelect, onSelectTask }: { open: boolean; onOpenChange: (open: boolean) => void; onSelect: (result: Result) => Promise<void>; onSelectTask: (id: string) => Promise<void> }) {
  const [scope, setScope] = useState<"tasks" | "schedule">("tasks");
  const [input, setInput] = useState("");
  const [keyword, setKeyword] = useState("");
  const [page, setPage] = useState(0);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [history, setHistory] = useState<string[]>([]);
  const [recent, setRecent] = useState(recentTasks);
  useEffect(() => {
    if (!open) return;
    setHistory(searchHistory());
    setRecent(recentTasks());
  }, [open]);
  useEffect(() => { const timer = window.setTimeout(() => { setKeyword(input.trim()); setPage(0); }, 250); return () => clearTimeout(timer); }, [input]);
  const schedule = useQuery({ queryKey: ["schedule-search", keyword, page], queryFn: () => api.searchSchedule(keyword, page * 50), enabled: open && !!keyword && scope === "schedule", retry: false, staleTime: 0 });
  const tasks = useQuery({
    queryKey: [...qk.tasks, "all"],
    queryFn: () => api.listTasks(),
    enabled: open && ((!input.trim() && recent.length > 0) || (!!keyword && scope === "tasks")),
    retry: false,
    staleTime: 0,
  });
  const query = scope === "tasks" ? tasks : schedule;
  const matches: (Task | Result)[] = scope === "tasks"
    ? (tasks.data ?? []).filter((task) => task.title.toLowerCase().includes(keyword.toLowerCase())).slice(page * 50, page * 50 + 51)
    : schedule.data ?? [];
  const target = scope === "tasks" ? "任务" : "日程";
  const recentMatches = recent.flatMap(({ id }) => {
    const task = tasks.data?.find((item) => item.id === id);
    return task ? [task] : [];
  });

  async function select(item: Task | Result) {
    setPending(true);
    setError("");
    try {
      if ("title" in item) await onSelectTask(item.id);
      else await onSelect(item);
      rememberCurrentKeyword();
      onOpenChange(false);
    } catch {
      setError(`${target}已变更或暂时无法读取，请刷新搜索结果后重试。`);
      void query.refetch();
    } finally {
      setPending(false);
    }
  }
  function rememberCurrentKeyword() {
    if (!keyword.trim()) return;
    rememberSearch(keyword);
    setHistory(searchHistory());
  }
  return <Dialog open={open} onOpenChange={onOpenChange} className="h-[min(520px,calc(100dvh-72px))] w-[min(560px,calc(100vw-32px))]">
    <header className="flex items-center justify-between border-b border-line px-5 py-4"><div><DialogTitle className="text-base font-semibold">搜索</DialogTitle><DialogDescription className="mt-1 text-xs text-ink-muted">{scope === "tasks" ? "按标题搜索，选择结果后打开任务详情" : "按标题、内容或标签搜索，选择结果后定位到日程"}</DialogDescription></div><Button variant="ghost" size="iconSm" aria-label="关闭搜索" onClick={() => onOpenChange(false)}><X size={16} /></Button></header>
    <div className="flex gap-2 px-5 pt-3" role="group" aria-label="搜索范围">
      <Button size="xs" variant="ghost" aria-pressed={scope === "tasks"} disabled={pending} onClick={() => { setScope("tasks"); setPage(0); setError(""); }}>全部任务</Button>
      <Button size="xs" variant="ghost" aria-pressed={scope === "schedule"} disabled={pending} onClick={() => { setScope("schedule"); setPage(0); setError(""); }}>日程</Button>
    </div>
    <div className="flex items-center gap-2 border-b border-line px-5 py-3"><Search size={18} className="text-ink-muted" /><input autoFocus aria-label="搜索关键词" value={input} onChange={(event) => setInput(event.target.value)} placeholder="输入关键词" className="h-9 min-w-0 flex-1 bg-transparent text-sm text-ink outline-none" /></div>
    <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3" aria-live="polite">
      {error && <p role="alert" className="mb-3 text-sm text-danger">{error}</p>}
      {!input.trim() && recentMatches.length > 0 && (
        <section aria-label="最近访问" className="mb-3 space-y-1">
          <div className="flex items-center justify-between px-1">
            <h3 className="text-xs font-medium text-ink-muted">最近访问</h3>
            <Button variant="ghost" size="xs" onClick={() => { clearRecentTasks(); setRecent([]); }}>清除最近访问</Button>
          </div>
          {recentMatches.map((task) => (
            <button key={task.id} type="button" disabled={pending} onClick={() => void select(task)}
              className="block w-full truncate rounded-lg px-3 py-2 text-left text-sm hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent">
              {task.title}
            </button>
          ))}
        </section>
      )}
      {!input.trim() ? history.length ? (
        <div className="space-y-1">
          <div className="flex items-center justify-between px-1 pb-1">
            <h3 className="text-xs font-medium text-ink-muted">最近搜索</h3>
            <Button variant="ghost" size="xs" onClick={() => { clearSearchHistory(); setHistory([]); }}>清除</Button>
          </div>
          {history.map((item) => (
            <button key={item} type="button" onClick={() => setInput(item)}
              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-ink hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent">
              <Search size={14} className="text-ink-muted" aria-hidden="true" />
              <span className="truncate">{item}</span>
            </button>
          ))}
        </div>
      ) : <p className="py-8 text-center text-sm text-ink-muted">输入关键词搜索{target}</p> : input.trim() !== keyword || query.isFetching ? <p role="status" className="py-8 text-center text-sm text-ink-muted">正在搜索…</p> : query.isError ? <div role="alert" className="py-8 text-center text-sm text-danger">搜索失败 <button className="underline" onClick={() => void query.refetch()}>重试</button></div> : !matches.length ? <p className="py-8 text-center text-sm text-ink-muted">没有找到匹配的{target}</p> : <div className="space-y-1">{matches.slice(0, 50).map((item) => <button key={item.id} disabled={pending} onClick={() => void select(item)} className="flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-left hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50"><span className="min-w-0"><span className="block truncate text-sm font-medium text-ink"><Highlighted text={"title" in item ? item.title : item.taskTitle} keyword={keyword} /></span>{"startAt" in item && <span className="mt-1 block text-xs tabular-nums text-ink-muted">{item.startAt.slice(0, 10)} · {formatClock(item.startAt)}–{formatClock(item.endAt)}</span>}</span><span className="shrink-0 text-xs text-ink-muted">{item.status === "completed" ? "已完成" : item.status === "cancelled" ? "已取消" : "unscheduled" in item && item.unscheduled ? "未安排" : "待完成"}</span></button>)}</div>}
    </div>
    {input.trim() && !pending && (
      <footer className="flex items-center justify-between border-t border-line px-4 py-2">
        <Button variant="ghost" size="sm" disabled={!keyword.trim()} onClick={rememberCurrentKeyword}>记住这次搜索</Button>
        <span className="text-xs text-ink-faint">搜索结果保留在本机</span>
      </footer>
    )}
    {keyword && (page > 0 || matches.length > 50) && <footer className="flex items-center justify-between border-t border-line px-4 py-2"><Button variant="ghost" size="sm" disabled={page === 0 || query.isFetching} onClick={() => setPage((p) => p - 1)}>上一页</Button><span className="text-xs text-ink-muted">第 {page + 1} 页</span><Button variant="ghost" size="sm" disabled={matches.length <= 50 || query.isFetching} onClick={() => setPage((p) => p + 1)}>下一页</Button></footer>}
  </Dialog>;
}
