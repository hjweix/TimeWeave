import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { AgentEngineId, AgentMessage, AgentRequestResult, AgentScheduleChange, AgentScheduleProposal, AgentSession, FreeSlot, Task, TimeBlock, TimeBlockKind } from "../types";
import { api } from "../api";
import { LocalScheduleDialog } from "./LocalScheduleDialog";
import { Button } from "./ui/Button";
import { Select } from "./ui/Select";
import {
  useAllTimeBlocks,
  useApplyAgentSchedule,
  useAppPreferences,
  useCancelAgentSchedule,
  useOperationHistory,
  useUndoUserScheduleAction,
  useUndoAgentSchedule,
} from "../hooks/useData";
import {
  AGENT_ACTIONS,
  selectTodayScheduled,
  selectUnscheduledTasks,
  type AgentActionItem,
  type AgentActionKind,
  agentSourceLabel,
  formatAgentIntentChips,
} from "../lib/agent";
import { selectCarryover } from "../lib/carryover";
import { CalendarClock, ChevronRight, Sparkles, Square, Trash2, Undo2, X } from "lucide-react";
import { toast } from "sonner";
import { MotionError, MotionItem, MotionPanel, Presence } from "./ui/MotionPresence";
import { ConfirmDialog } from "./ui/ConfirmDialog";

function localToday(): string {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate(),
  ).padStart(2, "0")}`;
}

function configuredEngine(preferences: ReturnType<typeof useAppPreferences>["data"]): AgentEngineId {
  if (!preferences?.agentLlmEnabled) return "local-keyword";
  if (preferences.agentLlmProvider === "anthropic") return "anthropic";
  if (preferences.agentLlmProvider === "ollama") return "ollama";
  if (preferences.agentLlmProvider === "claude-code") return "claude-code";
  if (preferences.agentLlmProvider === "codex") return "codex";
  return "openai-compatible";
}

function summarizeAgentResult(result: AgentRequestResult): string {
  if (result.candidates.length === 0) return "没有找到匹配的任务。你可以换个关键词，或填写新任务名称后一起安排。";
  const names = result.candidates.slice(0, 3).map((candidate) => candidate.title).join("、");
  const date = result.intent.date ? `，日期是 ${result.intent.date}` : "";
  return `找到相关任务：${names}${date}。选择一个任务后，我会先展示可安排的时间，再等你确认。`;
}

function isScheduleQuery(text: string): boolean {
  return /(有什么|有哪些|查看|查询|列出|安排了什么|日程表|日程安排)/.test(text);
}

function agentErrorMessage(error: unknown, fallback: string): string {
  const raw = error instanceof Error
    ? error.message
    : typeof error === "string"
      ? error
      : error && typeof error === "object" && "message" in error && typeof error.message === "string"
        ? error.message
        : "";
  if (!raw) return fallback;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && "message" in parsed && typeof parsed.message === "string") {
      return parsed.message;
    }
  } catch {
    // Native invoke errors may already contain a human-readable message.
  }
  return raw;
}

function proposalConflictLabels(proposal: AgentScheduleProposal, blocks: TimeBlock[]): string[] {
  const targets = proposal.changes.flatMap((change) => {
    const block = "blockId" in change ? blocks.find((item) => item.id === change.blockId) : undefined;
    if (change.type === "delete") return [];
    const startAt = change.type === "create" ? change.startAt : change.type === "move" ? change.newStart : block?.startAt;
    const endAt = change.type === "create" ? change.endAt : change.type === "resize" ? change.newEnd : change.type === "move" ? change.newEnd : block?.endAt;
    if (!startAt || !endAt) return [];
    return [{ blockId: change.type === "create" ? change.blockId : change.blockId, title: change.type === "create" ? change.taskTitle ?? "新任务" : block?.taskTitle ?? "日程", start: Date.parse(startAt), end: Date.parse(endAt) }];
  });
  const changedIds = new Set(proposal.changes.flatMap((change) => "blockId" in change ? [change.blockId] : []));
  const untouched = blocks.filter((block) => !changedIds.has(block.id) && block.status !== "cancelled").map((block) => ({
    title: block.taskTitle, start: Date.parse(block.startAt), end: Date.parse(block.endAt),
  }));
  const warnings = new Set<string>();
  targets.forEach((target, index) => {
    const others = [...untouched, ...targets.filter((_, otherIndex) => otherIndex !== index)];
    for (const other of others) {
      if (target.start < other.end && other.start < target.end) warnings.add(`${target.title} 与 ${other.title} 时间重叠`);
    }
  });
  return [...warnings];
}

export function AgentSchedulerPanel({
  open,
  hidden,
  surface = "overlay",
  onOpenChange,
  tasks,
  onPreview,
  resetKey,
  context,
}: {
  open: boolean;
  /**
   * Whether the panel stays mounted while another pane is in front of it.
   *
   * The Agent and the task detail share one right rail. Switching the tab
   * keeps the conversation and the unsent draft alive, so the panel is
   * hidden instead of unmounted.
   */
  hidden?: boolean;
  /**
   * Where the panel is placed.
   *
   * `overlay` floats above the workspace and is used in narrow windows.
   * `rail` fills the right rail of the workspace so the calendar keeps its
   * width.
   */
  surface?: "overlay" | "rail";
  onOpenChange: (open: boolean) => void;
  tasks: Task[];
  context?: { date: string; task?: Pick<Task, "id" | "title"> };
  resetKey: number;
  onPreview: (task: Task, initial: {
    date?: string;
    duration?: number;
    windowStart?: string;
    windowEnd?: string;
    kind?: TimeBlockKind;
  }, options?: { createTask?: boolean; editBlock?: TimeBlock }) => void;
}) {
  const [text, setText] = useState("");
  const [localOpen, setLocalOpen] = useState(false);
  useEffect(() => { if (!open || hidden) setLocalOpen(false); }, [open, hidden]);
  const [submittedQuery, setSubmittedQuery] = useState(false);
  const [contextDate, setContextDate] = useState<string | null>(null);
  const [contextTaskId, setContextTaskId] = useState<string | null>(null);
  const contextTask = tasks.find((task) => task.id === contextTaskId);
  const [result, setResult] = useState<AgentRequestResult | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [parsing, setParsing] = useState(false);
  const [agentAnnouncement, setAgentAnnouncement] = useState("");
  const [streamedText, setStreamedText] = useState("");
  const [streamProgress, setStreamProgress] = useState("");
  const streamedTextRef = useRef("");
  const running = useRef<string | null>(null);
  const sessionRevision = useRef(0);
  const stopped = useRef(false);
  const [pending, setPending] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ content: string; saved: boolean; detail: string } | null>(null);
  const [idleSeconds, setIdleSeconds] = useState(0);
  useEffect(() => {
    setIdleSeconds(0);
    if (!parsing || streamedText) return;
    const start = performance.now();
    const timer = window.setInterval(() => setIdleSeconds(Math.floor((performance.now() - start) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, [parsing, streamProgress, Boolean(streamedText)]);
  const panelContentElement = useRef<HTMLDivElement>(null);
  const chatHistoryElement = useRef<HTMLDivElement>(null);
  const shouldFollowLatestRef = useRef(true);
  const generatedProposalElement = useRef<HTMLDivElement>(null);
  const [activeRequestId, setActiveRequestId] = useState<string | null>(null);
  const [actionView, setActionView] = useState<{
    kind: AgentActionKind;
    items: AgentActionItem[];
    title?: string;
    emptyText?: string;
  } | null>(null);
  const [selectedActionBlockId, setSelectedActionBlockId] = useState<string | null>(null);
  const [picker, setPicker] = useState<AgentActionKind | null>(null);
  const [moreActionsOpen, setMoreActionsOpen] = useState(false);
  const [pendingFreeSlot, setPendingFreeSlot] = useState<{ slot: FreeSlot; durationMinutes: number } | null>(null);
  const [sessions, setSessions] = useState<AgentSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AgentMessage[]>([]);
  const [authorizedTaskIds, setAuthorizedTaskIds] = useState<string[]>([]);
  const [createTaskTitle, setCreateTaskTitle] = useState("");
  const [clearHistoryOpen, setClearHistoryOpen] = useState(false);
  const [deleteProposal, setDeleteProposal] = useState<{
    proposal: AgentScheduleProposal;
    block: TimeBlock;
  } | null>(null);
  const [generatedProposal, setGeneratedProposal] = useState<{ proposal: AgentScheduleProposal; summary: string } | null>(null);
  const generatedProposalRef = useRef(generatedProposal);
  generatedProposalRef.current = generatedProposal;
  const sessionsLoaded = useRef(false);
  // The panel loads its history when it opens. If the user starts a
  // conversation before that load finishes, the late result must not take
  // over the visible conversation: it would swap the active session and
  // replace the messages with another session's history.
  const userInteractedRef = useRef(false);
  const preferences = useAppPreferences();
  const allBlocks = useAllTimeBlocks();
  const operationHistory = useOperationHistory(open);
  const reversibleOperations = operationHistory.data?.filter((entry) => entry.reversible) ?? [];
  const undoUserOperation = useUndoUserScheduleAction();
  const undoOperation = useUndoAgentSchedule();
  const applyAgentSchedule = useApplyAgentSchedule();
  const cancelAgentSchedule = useCancelAgentSchedule();

  const sourceLabel = agentSourceLabel(preferences.data);
  const currentEngine = configuredEngine(preferences.data);
  const blocks = allBlocks.data ?? [];
  const generatedProposalConflicts = generatedProposal
    ? proposalConflictLabels(generatedProposal.proposal, blocks)
    : [];

  useEffect(() => {
    if (!open || sessionsLoaded.current) return;
    sessionsLoaded.current = true;
    void api.listAgentSessions().then(async (items) => {
      if (userInteractedRef.current) return;
      setSessions(items);
      const latest = items.find((item) => item.messageCount > 0);
      if (latest) {
        const [history, access] = await Promise.all([
          api.listAgentMessages(latest.id),
          api.listAgentTaskContentAccess(latest.id),
        ]);
        if (userInteractedRef.current) return;
        setActiveSessionId(latest.id);
        setMessages(history);
        setAuthorizedTaskIds(access);
      }
    }).catch((err) => {
      setError(err instanceof Error ? err.message : "读取 Agent 历史失败");
    });
  }, [open]);

  useEffect(() => {
    if (resetKey === 0) return;
    if (generatedProposalRef.current) void api.cancelAgentSchedule(generatedProposalRef.current.proposal.id).catch(() => undefined);
    setText("");
    setResult(null);
    setSelectedId(null);
    setError(null);
    setActionView(null);
    setSelectedActionBlockId(null);
    setPendingFreeSlot(null);
    setGeneratedProposal(null);
    setPicker(null);
    setCreateTaskTitle("");
    setStreamedText("");
    setStreamProgress("");
  }, [resetKey]);

  useEffect(() => {
    if (open || !deleteProposal) return;
    void api.cancelAgentSchedule(deleteProposal.proposal.id).catch(() => undefined);
    setDeleteProposal(null);
  }, [open, deleteProposal?.proposal.id]);

  useEffect(() => {
    if (open || !generatedProposal) return;
    void api.cancelAgentSchedule(generatedProposal.proposal.id).catch(() => undefined);
    setGeneratedProposal(null);
  }, [open, generatedProposal?.proposal.id]);

  useEffect(() => {
    if (!generatedProposal) return;
    const frame = window.requestAnimationFrame(() => {
      generatedProposalElement.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [generatedProposal]);

  useEffect(() => {
    const content = panelContentElement.current;
    if (!open || !content || (!messages.length && !pending) || !shouldFollowLatestRef.current) return;
    const frame = window.requestAnimationFrame(() => {
      const proposal = generatedProposalElement.current;
      if (proposal) {
        const proposalBottom = proposal.getBoundingClientRect().bottom - content.getBoundingClientRect().top + content.scrollTop;
        content.scrollTop = Math.max(0, proposalBottom - content.clientHeight);
      } else {
        // Follow the conversation itself. Scrolling the whole panel to the
        // bottom can push the chat out of sight when the panel is taller
        // than the window.
        chatHistoryElement.current?.lastElementChild?.scrollIntoView({ block: "nearest" });
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open, messages.length, pending, parsing, failure, streamedText, streamProgress, actionView, generatedProposal, deleteProposal, picker, result, reversibleOperations.length]);

  async function saveReply(sessionId: string, content: string, requestId: string) {
    let message: AgentMessage;
    try {
      message = await api.appendAgentMessage(sessionId, "assistant", content);
    } catch {
      // A storage failure after generation must never rerun the model or its tools.
      message = { id: requestId, sessionId, role: "assistant", content, createdAt: new Date().toISOString() };
      setError("回复仅保留在当前窗口，未能保存到会话。");
    }
    setMessages(current => [...current, message]);
  }

  async function parse(retry?: NonNullable<typeof failure>) {
    if ((!retry && !text.trim()) || running.current || parsing) return;
    const started = performance.now();
    const requestId = globalThis.crypto?.randomUUID?.();
    if (!requestId) {
      setError("当前环境无法安全创建 Agent 请求标识");
      return;
    }
    sessionRevision.current++;
    running.current = requestId;
    stopped.current = false;
    userInteractedRef.current = true;
    shouldFollowLatestRef.current = true;
    const references = [
      contextDate && `日期：${contextDate}`,
      contextTask && `任务：${JSON.stringify(contextTask.title)}（ID：${contextTask.id}）`,
    ].filter(Boolean);
    const requestText = retry?.content ?? (references.length
      ? `${text.trim()}\n\n附加上下文\n${references.join("\n")}`
      : text.trim());
    let session = sessions.find((item) => item.id === activeSessionId);
    let saved = retry?.saved ?? false;
    if (saved && session?.engine !== currentEngine) {
      running.current = null;
      setError("会话提供方已变化，请切回原提供方后重试。");
      return;
    }
    if (!saved && session?.engine !== currentEngine) {
      session = undefined;
      setMessages([]);
      setActiveSessionId(null);
      setAuthorizedTaskIds([]);
    }
    setSubmittedQuery(isScheduleQuery(requestText));
    if (!retry) {
      setText("");
      setContextDate(null);
      setContextTaskId(null);
    }
    setPending(saved ? null : requestText);
    setFailure(null);
    setError(null);
    setAgentAnnouncement("正在处理消息。");
    setResult(null);
    setSelectedId(null);
    setCreateTaskTitle("");
    setActionView(null);
    setSelectedActionBlockId(null);
    setPendingFreeSlot(null);
    setParsing(true);
    streamedTextRef.current = "";
    setStreamedText("");
    setStreamProgress("");
    setActiveRequestId(requestId);
    let preparedMs: number | undefined;
    let firstTextMs: number | undefined;
    let replyMs: number | undefined;
    try {
      if (generatedProposal) await cancelGeneratedProposal();
      if (deleteProposal) await cancelDeleteProposal();
      if (!session) {
        const created = await api.createAgentSession(currentEngine);
        session = created;
        setSessions((current) => [created, ...current]);
        setActiveSessionId(created.id);
        // A new session cannot have previous task grants.
        setAuthorizedTaskIds([]);
      }
      if (!saved) {
        const userMessage = await api.appendAgentMessage(session.id, "user", requestText);
        saved = true;
        setPending(null);
        setMessages((current) => [...current, userMessage]);
      }
      preparedMs = performance.now() - started;
      if (stopped.current) throw new Error("Agent 请求已取消");
      let accepting = true;
      const parsed = await api.parseAgentRequest(requestText, session.id, requestId, (event) => {
        if (!accepting || stopped.current) return;
        if (event.type === "textDelta") {
          if (!event.text) return;
          const isFirstTextDelta = streamedTextRef.current.length === 0;
          streamedTextRef.current += event.text;
          setStreamedText(streamedTextRef.current);
          firstTextMs ??= performance.now() - started;
          setStreamProgress("");
          if (isFirstTextDelta) setAgentAnnouncement("正在生成 Agent 回复…");
        } else if (event.type === "toolStarted") {
          const labels: Record<string, string> = {
            query_schedule: "正在查询日程…",
            find_free_slots: "正在查找空档…",
            propose_schedule_changes: "正在整理变更方案…",
          };
          setStreamProgress(labels[event.name] ?? "正在处理日程工具…");
          setAgentAnnouncement(labels[event.name] ?? "正在处理日程工具…");
        } else {
          setStreamProgress("日程数据已就绪…");
          setAgentAnnouncement("日程数据已就绪，正在整理回复。");
        }
      }).finally(() => { accepting = false; });
      if (stopped.current) throw new Error("Agent 请求已取消");
      replyMs = performance.now() - started;
      setActiveRequestId(null);
      setResult(parsed);
      setSelectedId(parsed.candidates[0]?.taskId ?? null);
      const queryDate = parsed.intent.date ?? localToday();
      const scheduleQuery = isScheduleQuery(requestText);
      const modelText = parsed.responseText?.trim() ?? "";
      let responseText = modelText || summarizeAgentResult(parsed);
      if (parsed.toolCall?.name === "propose_schedule_changes") {
        const args = parsed.toolCall.arguments;
        const changes = args.changes as AgentScheduleChange[];
        if (!Array.isArray(changes) || changes.length === 0 || changes.length > 40) {
          throw new Error("Agent 返回的日程方案格式无效");
        }
        const summary = typeof args.summary === "string" ? args.summary : "日程调整方案";
        const proposal = await api.prepareAgentSchedule(changes);
        setGeneratedProposal({ proposal, summary });
        responseText = `我整理了 ${proposal.changes.length} 项日程调整，先预览方案；确认后才会写入日程。`;
      } else if (parsed.toolResponse?.kind === "schedule" || scheduleQuery) {
        const dayItems = parsed.toolResponse?.kind === "schedule"
          ? parsed.toolResponse.items.map((block) => ({
            taskId: block.taskId,
            title: block.taskTitle,
            info: `${block.startAt.slice(11, 16)}–${block.endAt.slice(11, 16)}`,
            timeBlockId: block.id,
          }))
          : selectTodayScheduled(tasks, blocks, queryDate);
        const items = dayItems;
        if (!modelText) {
          responseText = items.length > 0
            ? `${queryDate} 共找到 ${items.length} 条日程，可在下方逐条查看或调整。`
            : `${queryDate} 没有找到已安排的日程。`;
        }
        setActionView({
          kind: "today",
          items,
          title: `${queryDate} 的日程`,
          emptyText: items.length === 0
            ? `${queryDate} 没有找到匹配的日程`
            : undefined,
        });
      } else if (parsed.toolResponse?.kind === "freeSlots") {
        responseText = parsed.toolResponse.slots.length > 0
          ? `找到 ${parsed.toolResponse.slots.length} 个不少于 ${parsed.toolResponse.durationMinutes ?? "所需"} 分钟的空档。`
          : `${parsed.toolResponse.date ?? queryDate} 没有符合时长的空档。`;
        setActionView({
          kind: "today",
          title: `${parsed.toolResponse.date ?? queryDate} 的可用时间`,
          items: parsed.toolResponse.slots.map((slot) => ({
            taskId: "",
            title: "可用时间",
            info: `${slot.startAt.slice(11, 16)}–${slot.endAt.slice(11, 16)} · ${slot.durationMinutes} 分钟`,
            freeSlot: slot,
            requestedDurationMinutes: parsed.toolResponse?.durationMinutes ?? slot.durationMinutes,
          })),
          emptyText: parsed.toolResponse.slots.length === 0 ? "没有符合条件的空档" : undefined,
        });
      }
      if (responseText) firstTextMs ??= performance.now() - started;
      setStreamProgress("");
      setStreamedText(responseText);
      await saveReply(session.id, responseText, requestId);
      setAgentAnnouncement("Agent 回复已完成，可在对话记录中查看。");
    } catch (err) {
      const detail = agentErrorMessage(err, "解析失败，请重试");
      const cancelled = saved && (stopped.current || detail.includes("Agent 请求已取消"));
      if (!cancelled) {
        setFailure({ content: requestText, saved, detail });
        setAgentAnnouncement(saved ? "获取回复失败，可重试。" : "消息保存失败，可重试。");
      } else if (session) {
        const content = [streamedTextRef.current.trim(), "已停止生成。"].filter(Boolean).join("\n\n");
        setAgentAnnouncement("已停止生成。");
        await saveReply(session.id, content, requestId);
      }
    } finally {
      console.debug("[Agent timing]", { requestId, preparedMs, firstTextMs, replyMs, totalMs: performance.now() - started });
      running.current = null;
      if (saved) {
        // Refresh titles outside the send path. Ignore late results from earlier turns.
        const revision = ++sessionRevision.current;
        void api.listAgentSessions().then(items => {
          if (revision === sessionRevision.current) setSessions(items);
        }).catch(() => {
          if (revision === sessionRevision.current) setError("会话列表刷新失败");
        });
      }
      setActiveRequestId(null);
      setParsing(false);
      setStreamedText("");
      setStreamProgress("");
    }
  }

  async function stopGeneration() {
    if (!activeRequestId) return;
    try {
      stopped.current = true;
      setActiveRequestId(null);
      await api.cancelAgentRequest(activeRequestId);
    } catch (err) {
      if (running.current === activeRequestId) {
        stopped.current = false;
        setActiveRequestId(activeRequestId);
        setError(err instanceof Error ? err.message : "停止 Agent 请求失败");
      }
    }
  }

  async function selectSession(sessionId: string) {
    userInteractedRef.current = true;
    shouldFollowLatestRef.current = true;
    if (generatedProposal) await api.cancelAgentSchedule(generatedProposal.proposal.id).catch(() => undefined);
    setGeneratedProposal(null);
    if (deleteProposal) await cancelDeleteProposal();
    setFailure(null);
    setPending(null);
    setActiveSessionId(sessionId || null);
    setResult(null);
    setSelectedId(null);
    setActionView(null);
    setSelectedActionBlockId(null);
    setPendingFreeSlot(null);
    setPicker(null);
    setText("");
    setCreateTaskTitle("");
    if (!sessionId) {
      setMessages([]);
      setAuthorizedTaskIds([]);
      return;
    }
    try {
      const [messages, authorizedTaskIds] = await Promise.all([
        api.listAgentMessages(sessionId),
        api.listAgentTaskContentAccess(sessionId),
      ]);
      setMessages(messages);
      setAuthorizedTaskIds(authorizedTaskIds);
    } catch (err) {
      setError(err instanceof Error ? err.message : "读取 Agent 会话失败");
    }
  }
  async function newConversation() {
    userInteractedRef.current = true;
    if (!activeSessionId && !result && !generatedProposal && !deleteProposal && !failure) return;
    setError(null);
    await selectSession("");
  }

  async function setTaskContentAccess(taskId: string, enabled: boolean) {
    if (!activeSessionId) return;
    try {
      await api.setAgentTaskContentAccess(activeSessionId, taskId, enabled);
      setAuthorizedTaskIds((current) => enabled
        ? [...new Set([...current, taskId])]
        : current.filter((id) => id !== taskId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "更新任务正文授权失败");
    }
  }

  function previewNewTask() {
    const title = createTaskTitle.trim();
    if (!title) return;
    const now = new Date().toISOString();
    const task: Task = {
      id: globalThis.crypto?.randomUUID?.() ?? `agent-draft-${Date.now()}`,
      title,
      markdownContent: "",
      status: "pending",
      priority: 0,
      visibility: "private",
      createdAt: now,
      updatedAt: now,
      completedAt: null,
      inboxSortOrder: tasks.length,
      tags: [],
    };
    onPreview(task, {
      date: result?.intent.date ?? undefined,
      duration: result?.intent.durationMinutes ?? undefined,
      windowStart: result?.intent.windowStart ?? undefined,
      windowEnd: result?.intent.windowEnd ?? undefined,
      kind: result?.intent.kind ?? undefined,
    }, { createTask: true });
  }

  async function clearHistory() {
    sessionRevision.current++;
    try {
      if (generatedProposal) await api.cancelAgentSchedule(generatedProposal.proposal.id).catch(() => undefined);
      setGeneratedProposal(null);
      await api.clearAgentHistory();
      setFailure(null);
      setPending(null);
      setSessions([]);
      setActiveSessionId(null);
      setMessages([]);
      setAuthorizedTaskIds([]);
      setText("");
      setResult(null);
      setSelectedId(null);
      setActionView(null);
      setSelectedActionBlockId(null);
      setPendingFreeSlot(null);
      setPicker(null);
      setError(null);
      setCreateTaskTitle("");
      toast.success("Agent 历史已清空");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "清空历史失败");
    }
  }

  function schedule(targetId?: string) {
    const id = targetId ?? selectedId;
    if (!id) return;
    const match = result?.candidates.find((candidate) => candidate.taskId === id);
    const task = match
      ? tasks.find((item) => item.id === match.taskId)
      : null;
    const intent = result?.intent;
    if (!task || !intent) return;
    onPreview(task, {
      date: intent.date ?? undefined,
      duration: intent.durationMinutes ?? undefined,
      windowStart: intent.windowStart ?? undefined,
      windowEnd: intent.windowEnd ?? undefined,
      kind: intent.kind ?? undefined,
    });
  }

  async function runAction(kind: AgentActionKind) {
    sessionRevision.current++;
    setFailure(null);
    setPending(null);
    shouldFollowLatestRef.current = true;
    setError(null);
    setResult(null);
    setSelectedId(null);
    setSelectedActionBlockId(null);
    setPendingFreeSlot(null);
    setPicker(null);
    if (kind === "schedule") {
      setActionView(null);
      setPicker(kind);
      return;
    }
    let items: AgentActionItem[] = [];
    if (kind === "unscheduled") {
      items = selectUnscheduledTasks(tasks, blocks);
    } else if (kind === "today") {
      items = selectTodayScheduled(tasks, blocks, localToday());
    } else if (kind === "carryover") {
      const carryover = selectCarryover(blocks, localToday());
      items = carryover.groups.flatMap((group) =>
        group.items.map((block) => ({
          taskId: block.taskId,
          title: block.taskTitle,
          info: `${group.date.slice(5)} ${block.startAt.slice(11, 16)}–${block.endAt.slice(11, 16)}`,
          timeBlockId: block.id,
        })),
      );
    }
    const today = localToday();
    const title = kind === "today"
      ? `${today} 的日程`
      : kind === "unscheduled"
        ? "未安排的任务"
        : "遗留事项";
    setActionView({ kind, items, title });

    const prompt = kind === "today"
      ? `看看今天有什么安排（${today}）`
      : kind === "unscheduled"
        ? "查看未安排任务"
        : "看看遗留事项";
    const entries = items.map((item) => `- ${item.title}${item.info ? ` · ${item.info}` : ""}`);
    const response = items.length > 0
      ? `${title}，共 ${items.length} 项：\n${entries.join("\n")}`
      : `${title}：${actionEmptyText[kind]}`;

    void (async () => {
      try {
        let session = sessions.find((item) => item.id === activeSessionId);
        if (!session || session.engine !== currentEngine) {
          session = await api.createAgentSession(currentEngine);
          setSessions((current) => [session!, ...current]);
          setActiveSessionId(session.id);
          setMessages([]);
          setAuthorizedTaskIds(await api.listAgentTaskContentAccess(session.id));
        }
        const userMessage = await api.appendAgentMessage(session.id, "user", prompt);
        const assistantMessage = await api.appendAgentMessage(session.id, "assistant", response);
        setMessages((current) => [...current, userMessage, assistantMessage]);
        setSessions(await api.listAgentSessions());
        setAgentAnnouncement(`${title}，已保存到当前会话。`);
      } catch (err) {
        setError(err instanceof Error ? `查询结果已显示，但未能保存到会话：${err.message}` : "查询结果已显示，但未能保存到会话历史");
        setAgentAnnouncement("查询结果已显示，但未能保存到会话历史。");
      }
    })();
  }

  function pickTask(task: Task) {
    if (picker !== "schedule") return;
    const selectedSlot = pendingFreeSlot;
    setPicker(null);
    setPendingFreeSlot(null);
    onPreview(task, selectedSlot
      ? {
        date: selectedSlot.slot.startAt.slice(0, 10),
        duration: selectedSlot.durationMinutes,
        windowStart: selectedSlot.slot.startAt.slice(11, 16),
        windowEnd: selectedSlot.slot.endAt.slice(11, 16),
      }
      : {});
  }

  function moveBlock(blockId: string) {
    const block = blocks.find((candidate) => candidate.id === blockId);
    const task = block && tasks.find((candidate) => candidate.id === block.taskId);
    if (!block || !task) return;
    const duration = Math.max(5, Math.round((Date.parse(block.endAt) - Date.parse(block.startAt)) / 60_000));
    onPreview(task, {
      date: block.startAt.slice(0, 10),
      duration,
      windowStart: "00:00",
      windowEnd: "23:59",
    }, { editBlock: block });
  }

  async function proposeDelete(blockId: string) {
    const block = blocks.find((candidate) => candidate.id === blockId);
    if (!block) return;
    if (deleteProposal) {
      await cancelAgentSchedule.mutateAsync(deleteProposal.proposal.id).catch(() => undefined);
    }
    setError(null);
    try {
      const proposal = await api.prepareAgentSchedule([{ type: "delete", blockId }]);
      setDeleteProposal({ proposal, block });
    } catch (err) {
      setError(err instanceof Error ? err.message : "无法生成删除方案");
    }
  }

  async function cancelDeleteProposal() {
    if (!deleteProposal) return;
    try {
      await cancelAgentSchedule.mutateAsync(deleteProposal.proposal.id);
    } finally {
      setDeleteProposal(null);
    }
  }

  async function confirmDeleteProposal() {
    if (!deleteProposal) return;
    try {
      await applyAgentSchedule.mutateAsync(deleteProposal.proposal.id);
      setActionView((current) => current
        ? { ...current, items: current.items.filter((item) => item.timeBlockId !== deleteProposal.block.id) }
        : current);
      setSelectedActionBlockId(null);
      setDeleteProposal(null);
      toast.success("已删除本次日程，任务仍保留");
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除失败，请重新生成方案");
      setDeleteProposal(null);
    }
  }

  async function cancelGeneratedProposal() {
    if (!generatedProposal) return;
    await cancelAgentSchedule.mutateAsync(generatedProposal.proposal.id).catch(() => undefined);
    setGeneratedProposal(null);
  }

  async function confirmGeneratedProposal() {
    if (!generatedProposal) return;
    try {
      await applyAgentSchedule.mutateAsync(generatedProposal.proposal.id);
      setGeneratedProposal(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "方案执行失败，请重新生成方案");
      setGeneratedProposal(null);
    }
  }

  function moveSelection(delta: number) {
    const candidates = result?.candidates ?? [];
    if (candidates.length === 0) return;
    const currentIndex = candidates.findIndex((candidate) => candidate.taskId === selectedId);
    const nextIndex =
      (currentIndex < 0 ? 0 : currentIndex + delta + candidates.length) % candidates.length;
    setSelectedId(candidates[nextIndex].taskId);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Do not steal Enter or arrow keys while an IME is composing a candidate.
    // Some browsers report keyCode 229 without setting isComposing reliably.
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      if (text.trim()) {
        void parse();
      }
    } else if (event.key === "ArrowDown" && (result?.candidates.length ?? 0) > 0) {
      event.preventDefault();
      moveSelection(1);
    } else if (event.key === "ArrowUp" && (result?.candidates.length ?? 0) > 0) {
      event.preventDefault();
      moveSelection(-1);
    }
  }

  const chips = result ? formatAgentIntentChips(result.intent) : [];
  const pickerTasks = tasks
    .filter((task) => task.status !== "completed" && task.status !== "cancelled")
    .slice(0, 20);
  const openTaskCount = tasks.filter(
    (task) => task.status !== "completed" && task.status !== "cancelled",
  ).length;
  const actionEmptyText: Record<"unscheduled" | "today" | "carryover", string> = {
    unscheduled: "没有未安排的任务",
    today: "今天还没有安排",
    carryover: "没有遗留事项",
  };

  // The rail is narrower than the floating card, so the session picker and
  // the panel actions move to their own row instead of squeezing the title.
  const headerControls = (
    <div className="flex shrink-0 items-center gap-0.5">
      <div
        data-agent-session-select
        data-agent-session-value={activeSessionId ?? "__new_conversation__"}
        className={surface === "rail" ? "min-w-0 flex-1" : undefined}
      >
        <Select
          ariaLabel="Agent 历史会话"
          value={activeSessionId ?? "__new_conversation__"}
          onValueChange={(value) => void selectSession(value === "__new_conversation__" ? "" : value)}
          disabled={parsing}
          compact
          contentClassName="flex max-h-[min(16rem,var(--radix-select-content-available-height))] max-w-[min(18rem,calc(100vw-24px))] flex-col"
          className={surface === "rail" ? "h-7 w-full min-w-0 text-[11px]" : "h-7 max-w-[104px] text-[11px]"}
          options={[
            { value: "__new_conversation__", label: "新对话" },
            ...sessions
              .filter((session) => session.id === activeSessionId || session.messageCount > 0)
              .map((session) => ({ value: session.id, label: session.title })),
          ]}
        />
      </div>
      <Button variant="ghost" size="iconSm" aria-label="新建 Agent 会话" title="新建会话" onClick={() => void newConversation()} disabled={parsing}>
        <Sparkles className="h-3.5 w-3.5" />
      </Button>
      <Button variant="ghost" size="iconSm" data-agent-clear-history aria-label="清空历史" title="清空历史" onClick={() => setClearHistoryOpen(true)} disabled={sessions.length === 0 || parsing}>
        <Trash2 className="h-3.5 w-3.5" />
      </Button>
      <Button variant="ghost" size="iconSm" aria-label="关闭 Agent" title="关闭" onClick={() => onOpenChange(false)}>
        <X className="h-3.5 w-3.5" />
      </Button>
    </div>
  );

  return (
    <>
    <Presence>
    {open && (
    <MotionPanel
      key="agent-panel"
      id="agent-scheduler-panel"
      data-agent-panel
      data-agent-surface={surface}
      role="dialog"
      aria-label="Agent 安排"
      style={hidden ? { display: "none" } : undefined}
      className={
        surface === "rail"
          ? "flex h-full min-h-0 w-full flex-col gap-3 overflow-hidden bg-surface p-4 text-ink"
          : "fixed bottom-24 right-5 z-[125] flex max-h-[calc(100dvh-8rem)] min-h-0 w-[420px] max-w-[calc(100vw-40px)] flex-col gap-3 overflow-hidden rounded-2xl border border-line bg-surface p-4 text-ink shadow-[0_0_0_1px_var(--hairline-08),0_24px_80px_var(--shadow-drop-22)]"
      }
    >
      <div data-agent-announcement role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {agentAnnouncement}
      </div>
      <div className={surface === "rail" ? "flex flex-col gap-2 border-b border-line pb-2.5" : "flex flex-col border-b border-line pb-2.5"}>
        <div className="flex flex-1 items-center gap-2">
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-accent/10 text-accent">
            <CalendarClock className="h-4 w-4" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="text-[13px] font-semibold leading-tight">日程 Agent</span>
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-success" aria-hidden="true" />
            </div>
            <div className="truncate text-[10.5px] leading-tight text-ink-faint">{sourceLabel}</div>
          </div>
          {surface !== "rail" && headerControls}
        </div>
        {surface === "rail" && headerControls}
      </div>

      <div
        ref={panelContentElement}
        data-agent-panel-content
        onScroll={(event) => {
          const element = event.currentTarget;
          shouldFollowLatestRef.current = element.scrollHeight - element.scrollTop - element.clientHeight <= 32;
        }}
        className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain pr-1"
      >
      <div ref={chatHistoryElement} data-agent-chat-history role="log" aria-label="Agent 对话记录" aria-live="off" aria-relevant="additions" className="flex shrink-0 flex-col gap-2.5">
        {messages.length === 0 && !pending && !parsing ? (
          <div data-agent-empty-state className="rounded-xl border border-line bg-bg px-3 py-4 text-xs leading-relaxed text-ink-muted">
            <div className="mb-1 font-medium text-ink">你好，我可以帮你规划日程。</div>
            <div>你可以查询安排、查找空档或提出调整要求。任何日程变更都会先展示方案，等你确认后再执行。</div>
          </div>
        ) : (
          messages.map((message) => (
            <div
              key={message.id}
              data-agent-message={message.role}
              className={`max-w-[88%] whitespace-pre-wrap break-words rounded-xl px-3 py-2 text-xs leading-relaxed ${
                message.role === "user"
                  ? "self-end rounded-br-sm bg-accent-solid text-white"
                  : "self-start rounded-bl-sm bg-surface-2 text-ink"
              }`}
            >
              {message.role === "assistant" && /<\s*\/?\s*[|｜]\s*[|｜]\s*DSML\s*[|｜]\s*[|｜]/u.test(message.content)
                ? "这条回复包含未解析的工具调用。请检查模型端点或切换 Agent 提供方后重试。"
                : message.content}
            </div>
          ))
        )}
        {pending && <div data-agent-message="user" data-pending className="max-w-[88%] self-end whitespace-pre-wrap break-words rounded-xl rounded-br-sm bg-accent-solid px-3 py-2 text-xs leading-relaxed text-white">{pending}</div>}
        {parsing && streamedText && <div data-agent-stream-output aria-hidden="true" className="max-w-[88%] self-start whitespace-pre-wrap break-words rounded-xl rounded-bl-sm bg-surface-2 px-3 py-2 text-xs leading-relaxed text-ink">{streamedText}<span className="motion-safe:animate-pulse">▍</span></div>}
        {parsing && (!streamedText || streamProgress) && (
          <div data-agent-progress aria-hidden="true" className="flex min-h-6 items-center gap-1.5 self-start px-1 text-[11px] text-ink-faint">
            <span className="agent-dots"><i /><i /><i /></span>
            {streamProgress || (idleSeconds >= 1 ? "正在思考…" : "")}
            {idleSeconds >= 10 && ` 已等待 ${idleSeconds} 秒`}
          </div>
        )}
        {failure && <div className="self-start text-xs text-ink-muted">
          {failure.saved ? "暂时无法获取回复" : "消息未保存"}
          <Button size="xs" variant="ghost" onClick={() => void parse(failure)}>{failure.saved ? "重新尝试" : "重新发送"}</Button>
          <details className="break-words"><summary className="cursor-pointer">查看详情</summary>{failure.detail}</details>
        </div>}
        <Presence>
        {actionView && (
          <MotionItem
            key={`action-${actionView.kind}`}
            data-agent-action-results
            className="overflow-hidden rounded-xl border border-line bg-surface"
          >
            <div className="flex items-center justify-between gap-2 border-b border-line bg-bg px-3 py-2">
              <span className="text-[11.5px] font-semibold text-ink">
                {actionView.title ?? (actionView.items.length > 0 ? `${actionView.items.length} 项` : actionEmptyText[actionView.kind as "unscheduled" | "today" | "carryover"])}
              </span>
              <span className="shrink-0 text-[10.5px] text-ink-faint">
                {actionView.items.length > 0 ? `${actionView.items.length} 项` : ""}
                {actionView.items.some((item) => item.timeBlockId) ? " · 选择一项以操作" : ""}
              </span>
            </div>
            {actionView.items.length === 0 ? (
              <div className="px-3 py-2.5 text-xs text-ink-muted">
                {actionView.emptyText ?? actionEmptyText[actionView.kind as "unscheduled" | "today" | "carryover"]}
              </div>
            ) : (
              actionView.items.map((item) => {
                const task = tasks.find((candidate) => candidate.id === item.taskId);
                return (
                  <div
                    key={item.timeBlockId ?? item.taskId}
                    data-agent-action-item={item.timeBlockId ?? item.taskId}
                    data-selected={item.timeBlockId && selectedActionBlockId === item.timeBlockId ? "true" : "false"}
                    className={`flex items-center gap-2 border-b border-line px-3 py-1.5 last:border-b-0 ${item.timeBlockId && selectedActionBlockId === item.timeBlockId ? "bg-accent/5" : ""}`}
                  >
                    <button
                      type="button"
                      data-agent-select-block={item.timeBlockId}
                      aria-pressed={item.timeBlockId ? selectedActionBlockId === item.timeBlockId : undefined}
                      onClick={() => {
                        if (item.timeBlockId) setSelectedActionBlockId(item.timeBlockId);
                        else if (task) onPreview(task, {});
                      }}
                      className="flex min-h-9 min-w-0 flex-1 items-center gap-2 rounded text-left outline-none focus-visible:shadow-[0_0_0_2px_var(--ring-accent-35)]"
                    >
                      <span className="min-w-0 flex-1 truncate text-xs">{item.title}</span>
                      <span className="shrink-0 tabular-nums text-[10.5px] text-ink-faint">{item.info}</span>
                    </button>
                    {item.freeSlot && (
                      <Button
                        size="xs"
                        variant="outline"
                        data-agent-use-free-slot="true"
                        onClick={() => {
                          setPendingFreeSlot({
                            slot: item.freeSlot!,
                            durationMinutes: item.requestedDurationMinutes ?? item.freeSlot!.durationMinutes,
                          });
                          setSelectedActionBlockId(null);
                          setPicker("schedule");
                        }}
                        className="shrink-0"
                      >
                        为任务安排
                      </Button>
                    )}
                    {item.timeBlockId && selectedActionBlockId === item.timeBlockId && (
                      <div className="flex shrink-0 gap-1" data-agent-block-actions={item.timeBlockId}>
                        <button
                          type="button"
                          data-agent-move-block={item.timeBlockId}
                          onClick={() => moveBlock(item.timeBlockId!)}
                          className="min-h-9 rounded-md px-2 py-1.5 text-[11px] text-accent hover:bg-accent/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                        >
                          移到空档
                        </button>
                        <button
                          type="button"
                          data-agent-delete-block={item.timeBlockId}
                          onClick={() => void proposeDelete(item.timeBlockId!)}
                          className="min-h-9 rounded-md px-2 py-1.5 text-[11px] text-danger hover:bg-danger/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-danger"
                        >
                          删除本次
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </MotionItem>
        )}
        </Presence>
      </div>

      <Presence>
        {generatedProposal && (
          <MotionItem ref={generatedProposalElement} key={`agent-batch-${generatedProposal.proposal.id}`} data-agent-batch-proposal className="flex flex-col gap-2 rounded-xl border border-accent/30 bg-accent/5 px-3 py-3">
            <div className="text-xs font-medium text-ink">待确认：{generatedProposal.summary}</div>
            <div className="text-[11px] leading-relaxed text-ink-muted">共 {generatedProposal.proposal.changes.length} 项调整。确认后将作为一个事务执行；如果同一日程已被再次修改，系统会拒绝覆盖。</div>
            {generatedProposalConflicts.length > 0 && <div className="rounded-md bg-warning/10 px-2 py-1 text-[11px] text-warning">时间冲突：{generatedProposalConflicts.join("；")}。确认前请检查重叠安排。</div>}
            <div data-agent-proposal-changes className="flex shrink-0 flex-col gap-1">
              {generatedProposal.proposal.changes.map((change, index) => {
                const block = "blockId" in change ? blocks.find((item) => item.id === change.blockId) : undefined;
                const title = change.type === "create"
                  ? change.taskTitle ?? tasks.find((task) => task.id === change.taskId)?.title ?? "新任务"
                  : block?.taskTitle ?? "日程";
                const before = change.type === "move" || change.type === "resize"
                  ? `${block?.startAt.slice(10, 16) ?? ""}–${block?.endAt.slice(11, 16) ?? ""}`
                  : change.type === "delete" ? `${block?.startAt.slice(0, 16).replace("T", " ") ?? ""}（删除本次）` : "新增";
                const after = change.type === "move" ? `${change.newStart.slice(0, 16).replace("T", " ")}–${change.newEnd.slice(11, 16)}`
                  : change.type === "resize" ? `${block?.startAt.slice(0, 16).replace("T", " ") ?? ""}–${change.newEnd.slice(11, 16)}`
                    : change.type === "create" ? `${change.startAt.slice(0, 16).replace("T", " ")}–${change.endAt.slice(11, 16)}` : "移除安排";
                return <div key={`${change.type}-${change.blockId}-${index}`} className="text-[11px] text-ink-muted">{index + 1}. {title}：{before} → {after}{block?.scheduleRuleId && change.type !== "create" ? "（仅本次重复实例）" : ""}</div>;
              })}
            </div>
            <div className="flex justify-end gap-2">
              <Button size="xs" variant="outline" onClick={() => void cancelGeneratedProposal()} disabled={applyAgentSchedule.isPending}>取消方案</Button>
              <Button size="xs" onClick={() => void confirmGeneratedProposal()} disabled={applyAgentSchedule.isPending}>{applyAgentSchedule.isPending ? "处理中…" : "确认并执行"}</Button>
            </div>
          </MotionItem>
        )}
      </Presence>

      <Presence>
        {deleteProposal && (
          <MotionItem
            key={`agent-delete-${deleteProposal.proposal.id}`}
            data-agent-delete-proposal
            className="flex flex-col gap-2 rounded-xl border border-danger/30 bg-danger/5 px-3 py-3"
          >
            <div className="text-xs font-medium text-ink">待确认：删除本次日程</div>
            <div className="text-[11px] leading-relaxed text-ink-muted">
              将删除“{deleteProposal.block.taskTitle}”在 {deleteProposal.block.startAt.slice(0, 10)} {deleteProposal.block.startAt.slice(11, 16)}–{deleteProposal.block.endAt.slice(11, 16)} 的单次安排。任务和重复规则会保留。
              {deleteProposal.block.scheduleRuleId ? "这是重复日程的单次实例，仅删除本次。" : ""}
            </div>
            <div className="flex justify-end gap-2">
              <Button size="xs" variant="outline" onClick={() => void cancelDeleteProposal()} disabled={applyAgentSchedule.isPending}>取消</Button>
              <Button size="xs" variant="destructive" onClick={() => void confirmDeleteProposal()} disabled={applyAgentSchedule.isPending}>
                {applyAgentSchedule.isPending ? "处理中…" : "确认删除本次"}
              </Button>
            </div>
          </MotionItem>
        )}
      </Presence>

      <Presence>
      {picker && (
        <MotionItem key={`picker-${picker}`} data-agent-picker className="flex flex-col gap-1.5">
          <div className="flex flex-col gap-1 text-xs text-ink-muted">
            <span>{pendingFreeSlot
              ? `选择要安排到 ${pendingFreeSlot.slot.startAt.slice(0, 10)} ${pendingFreeSlot.slot.startAt.slice(11, 16)}–${pendingFreeSlot.slot.endAt.slice(11, 16)} 的任务`
              : "选择要安排的任务"}</span>
            {pendingFreeSlot && <span className="text-[11px] text-ink-faint">将按该空档预填时间；提交前仍可检查并确认方案。</span>}
          </div>
          {pickerTasks.length === 0 ? (
            <div className="rounded-lg bg-surface-2 px-3 py-2 text-xs text-ink-muted">
              没有可操作的任务
            </div>
          ) : (
            pickerTasks.map((task) => (
              <button
                key={task.id}
                type="button"
                data-agent-picker-item={task.id}
                onClick={() => pickTask(task)}
                className="flex items-center justify-between gap-2 rounded-lg border border-line bg-bg px-3 py-2 text-left text-sm transition-[border-color,background-color,opacity] hover:border-line-strong disabled:cursor-not-allowed disabled:opacity-50"
              >
                <span className="min-w-0 flex-1 truncate">{task.title}</span>
                <span className="shrink-0 text-[10px] text-ink-faint">
                </span>
              </button>
            ))
          )}
          {openTaskCount > 20 && (
            <div className="text-[10px] text-ink-faint">任务较多，可在输入框精确查找</div>
          )}
        </MotionItem>
      )}
      </Presence>

      <Presence>
        {result && !submittedQuery && result.candidates.length === 0 && (
        <MotionItem key="no-candidates" data-agent-create-task className="flex flex-col gap-2 rounded-lg bg-surface-2 px-3 py-3 text-xs text-ink-muted">
          <div>没有匹配到已有任务。你可以调整关键词，也可以在确认日程时一并新建任务。</div>
          <div className="flex gap-2">
            <input
              aria-label="新任务名称"
              data-agent-new-task-title
              value={createTaskTitle}
              onChange={(event) => setCreateTaskTitle(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
                  event.preventDefault();
                  previewNewTask();
                }
              }}
              placeholder="输入要创建的任务名称"
              className="min-w-0 flex-1 rounded-md border border-line bg-bg px-2 py-1.5 text-ink outline-none focus:border-accent"
            />
            <Button size="sm" onClick={previewNewTask} disabled={!createTaskTitle.trim()}>
              选时间并预览
            </Button>
          </div>
        </MotionItem>
      )}
      </Presence>

      <Presence>
        {reversibleOperations.length > 0 && (
          <MotionItem key="agent-operation-history" data-agent-reversible-operations className="flex flex-col gap-1.5 border-t border-line pt-3">
            <details className="group">
              <summary className="flex cursor-pointer list-none items-center gap-2 rounded-md py-1.5 text-xs font-medium text-ink-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-accent [&::-webkit-details-marker]:hidden">
                <ChevronRight aria-hidden="true" className="size-3.5 group-open:rotate-90" />
                可撤销的日程调整（{reversibleOperations.length}）
              </summary>
              <div className="mt-1.5 flex flex-col gap-1.5">
                {reversibleOperations.map((entry) => (
                  <div key={entry.id} data-agent-history-entry={entry.id} className="flex items-center justify-between gap-2 rounded-lg bg-surface-2 px-3 py-2">
                    <span className="min-w-0 flex-1 truncate text-xs text-ink-muted">
                      {new Date(entry.appliedAt).toLocaleString()} · {entry.source === "agent" ? "Agent" : "你"} · {entry.summary}
                    </span>
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={undoOperation.isPending || undoUserOperation.isPending}
                      onClick={() => void (entry.source === "agent"
                        ? undoOperation.mutateAsync(entry.id)
                        : undoUserOperation.mutateAsync(entry.id))
                        .then(() => toast.success(entry.source === "agent" ? "已撤销 Agent 日程调整" : "已撤销日程调整"))
                        .catch((err) => toast.error(err instanceof Error ? err.message : "撤销失败"))}
                    >
                      <Undo2 className="h-3.5 w-3.5" />撤销
                    </Button>
                  </div>
                ))}
              </div>
            </details>
          </MotionItem>
        )}
      </Presence>

      <Presence>
      {result && chips.length > 0 && (
        <MotionItem key="intent-chips" data-agent-chips className="flex flex-wrap gap-1.5">
          {chips.map((chip) => (
            <span
              key={chip.id}
              className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] text-ink-muted"
            >
              {chip.label}
            </span>
          ))}
        </MotionItem>
      )}
      </Presence>

      <Presence>
      {result && !submittedQuery && result.candidates.length > 0 && (
        <MotionItem key="agent-candidates" className="flex flex-col gap-1.5">
          {result.candidates.map((candidate) => {
            const task =
              tasks.find((item) => item.id === candidate.taskId);
            const selected = selectedId === candidate.taskId;
            return (
              <MotionItem
                key={candidate.taskId}
                data-agent-candidate={candidate.taskId}
                data-selected={selected ? "true" : "false"}
                className={`flex flex-col gap-2 rounded-lg border px-3 py-2 transition-[border-color,background-color,box-shadow] ${
                  selected
                    ? "border-accent bg-accent/8 shadow-[0_0_0_3px_var(--ring-accent-10)]"
                    : "border-line bg-bg hover:border-line-strong"
                }`}
              >
                <div className="flex w-full items-center gap-2">
                  <button
                    type="button"
                    data-agent-select={candidate.taskId}
                    onClick={() => setSelectedId(candidate.taskId)}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left outline-none focus-visible:shadow-[0_0_0_2px_var(--ring-accent-35)] rounded"
                  >
                    <span
                      className={`h-2 w-2 shrink-0 rounded-full ${
                        task?.priority === 3
                          ? "bg-danger"
                          : task?.priority === 2
                            ? "bg-warning"
                            : task?.priority === 1
                              ? "bg-success"
                              : "bg-ink-faint"
                      }`}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm">{candidate.title}</span>
                      <span className="block truncate text-[10px] text-ink-faint">
                        {task && task.tags.length > 0 ? ` · #${task.tags[0]}` : ""}
                      </span>
                    </span>
                  </button>
                  <Button
                    size="iconSm"
                    variant="ghost"
                    aria-label={`安排 ${candidate.title}`}
                    data-agent-schedule={candidate.taskId}
                    onClick={() => schedule(candidate.taskId)}
                  >
                    <CalendarClock className="h-4 w-4" />
                  </Button>
                </div>
                {preferences.data?.agentLlmEnabled && activeSessionId && (
                  <label className="flex cursor-pointer items-start gap-1.5 pl-4 text-[10px] leading-relaxed text-ink-faint">
                    <input
                      type="checkbox"
                      data-agent-task-content-access={candidate.taskId}
                      checked={authorizedTaskIds.includes(candidate.taskId)}
                      onChange={(event) => void setTaskContentAccess(candidate.taskId, event.target.checked)}
                      className="mt-0.5 accent-accent"
                    />
                    <span>允许后续消息向当前模型发送此任务正文</span>
                  </label>
                )}
              </MotionItem>
            );
          })}
          {preferences.data?.agentLlmEnabled && activeSessionId && (
            <div data-agent-task-content-privacy className="px-1 text-[10px] leading-relaxed text-ink-faint">
              默认只发送任务标题和安排信息。正文只会在本会话明确授权后，随后续消息发送给当前模型；可随时取消授权。
            </div>
          )}
        </MotionItem>
      )}
      </Presence>
      </div>

      <div className="flex shrink-0 flex-col gap-2 border-t border-line pt-2.5 max-[1000px]:gap-1">
      <div className="flex items-center gap-1.5">
        {AGENT_ACTIONS.slice(0, 3).map((action) => (
          <button
            key={action.id}
            type="button"
            data-agent-action={action.id}
            onClick={() => runAction(action.kind)}
            disabled={parsing}
            className="shrink-0 rounded-full border border-line bg-surface px-2.5 py-1 text-[11.5px] text-ink-muted outline-none transition-[border-color,color,box-shadow,opacity] hover:border-line-strong hover:text-ink focus-visible:shadow-[0_0_0_2px_var(--ring-accent-35)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {action.shortLabel}
          </button>
        ))}
        <div className="relative shrink-0">
          <button
            type="button"
            data-agent-action-more
            aria-expanded={moreActionsOpen}
            onClick={() => setMoreActionsOpen((open) => !open)}
            disabled={parsing}
            className="rounded-full border border-transparent px-2 py-1 text-[11.5px] text-ink-faint outline-none transition-[color,box-shadow,opacity] hover:text-ink focus-visible:shadow-[0_0_0_2px_var(--ring-accent-35)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            更多…
          </button>
          {moreActionsOpen && (
            <div className="absolute bottom-full right-0 z-10 mb-1 flex w-max flex-col gap-0.5 rounded-xl border border-line bg-surface p-1 shadow-[0_12px_32px_var(--shadow-drop-16)]">
              {AGENT_ACTIONS.slice(3).map((action) => (
                <button
                  key={action.id}
                  type="button"
                  data-agent-action={action.id}
                  onClick={() => {
                    setMoreActionsOpen(false);
                    runAction(action.kind);
                  }}
                  disabled={parsing}
                  className="whitespace-nowrap rounded-lg px-2.5 py-1.5 text-left text-[11.5px] text-ink-muted outline-none transition-[background-color,color] hover:bg-surface-2 hover:text-ink focus-visible:shadow-[0_0_0_2px_var(--ring-accent-35)]"
                >
                  {action.shortLabel}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      <div className="flex flex-wrap gap-1">
        <Button size="xs" variant="outline" disabled={parsing || !!generatedProposal || !!deleteProposal}
          onClick={() => setLocalOpen(true)}>
          <CalendarClock className="size-3.5" />一句话安排
        </Button>
      {context && <div className="flex min-w-0 flex-wrap gap-1" aria-label="随下一条消息发送的上下文">
        <Button size="xs" variant="ghost" disabled={parsing}
          aria-pressed={contextDate !== null}
          onClick={() => setContextDate(contextDate ? null : context.date)}>
          {contextDate ? `移除日期 ${contextDate}` : `附上日期 ${context.date}`}
        </Button>
        {(contextTask || context.task) && <Button size="xs" variant="ghost" disabled={parsing}
          aria-pressed={!!contextTask} className="max-w-full"
          onClick={() => setContextTaskId(contextTask ? null : context.task?.id ?? null)}>
          <span className="truncate">{contextTask ? `移除任务 ${contextTask.title}` : `附上任务 ${context.task?.title}`}</span>
        </Button>}
      </div>}
      </div>
      <textarea
        data-agent-input
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={handleKeyDown}
        placeholder="说说你想查询或调整什么日程…"
        rows={2}
        autoFocus={!hidden}
        className="w-full resize-none rounded-xl border border-line-strong bg-surface px-3 py-2 text-sm text-ink outline-none transition-[border-color,box-shadow] focus:border-accent focus:shadow-[0_0_0_3px_var(--ring-accent-12)]"
      />
      <div className="flex items-center gap-2">
        {parsing ? (
          <Button size="sm" variant="outline" data-agent-stop-button onClick={() => void stopGeneration()} disabled={!activeRequestId}>
            <Square className="h-3.5 w-3.5" />停止
          </Button>
        ) : (
          <Button size="sm" data-agent-send-button onClick={() => void parse()} disabled={!text.trim()}>
            <Sparkles className="h-3.5 w-3.5" />发送
          </Button>
        )}
        <Presence>
          {result && selectedId && (
            <MotionItem key="schedule-selected">
              <Button size="sm" data-agent-schedule-selected onClick={() => schedule()}>
                <CalendarClock className="h-3.5 w-3.5" />
                安排选中任务
              </Button>
            </MotionItem>
          )}
        </Presence>
        <span className="ml-auto shrink-0 text-[10px] text-ink-faint">{parsing ? "可继续输入，回复结束后发送" : "Enter 发送 · Shift+Enter 换行"}</span>
      </div>
      <Presence>
        {error && <MotionError key="agent-error"><div data-agent-error className="text-xs text-danger">{error}</div></MotionError>}
      </Presence>
      </div>
    </MotionPanel>
    )}
    </Presence>
    {localOpen && open && !hidden && <LocalScheduleDialog tasks={tasks} initial={text} onClose={() => setLocalOpen(false)} />}
    <ConfirmDialog
      open={clearHistoryOpen}
      onOpenChange={setClearHistoryOpen}
      title="清空 Agent 会话？"
      description="会删除本机保存的所有 Agent 会话与消息。此操作无法撤销。"
      confirmLabel="清空"
      onConfirm={async () => {
        setClearHistoryOpen(false);
        await clearHistory();
      }}
    />
    </>
  );
}
