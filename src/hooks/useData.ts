import {
  useMutation,
  useQuery,
  useQueryClient,
  useQueries,
} from "@tanstack/react-query";
import { useEffect } from "react";
import {
  api,
  type CreateScheduledTaskInput,
  type CreateTaskInput,
  type CreateTimeBlockInput,
  type ScheduleRuleInput,
  type UpdateTaskInput,
} from "../api";
import { mutationErrorHandler } from "../lib/mutationError";
import type {
  AgentScheduleChange,
  AppPreferences,
  TaskStatus,
  TimeBlockKind,
  UserScheduleAction,
} from "../types";

export const qk = {
  tasks: ["tasks"] as const,
  plannedTasks: ["plannedTasks"] as const,
  task: (id: string) => ["task", id] as const,
  blocks: (date: string) => ["blocks", date] as const,
  summary: (date: string) => ["summary", date] as const,
  tags: ["tags"] as const,
  projects: ["projects"] as const,
  rules: (taskId: string) => ["scheduleRules", taskId] as const,
  preferences: ["appPreferences"] as const,
  dockIconHidden: ["dockIconHidden"] as const,
  agentOperations: ["agentOperations"] as const,
  operationHistory: ["operationHistory"] as const,
  icloudStatus: ["icloudStatus"] as const,
};

export function useTasks(status?: TaskStatus) {
  return useQuery({
    queryKey: [...qk.tasks, status ?? "all"],
    queryFn: () => api.listTasks(status),
  });
}

export function usePlannedTasks(date: string) {
  return useQuery({
    queryKey: [...qk.plannedTasks, date],
    queryFn: () => api.listPlannedTasks(date),
    // A running application can cross midnight without a navigation or focus
    // event. Re-query so the backend rolls overdue marks into the new day.
    refetchInterval: 60_000,
  });
}

export function useSetPlannedTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ taskId, date, expectedDate }: { taskId: string; date: string | null; expectedDate?: string }) => api.setPlannedTask(taskId, date, expectedDate),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.plannedTasks }),
  });
}

export function useTask(id: string | null) {
  return useQuery({
    queryKey: qk.task(id ?? ""),
    queryFn: () => api.getTask(id as string),
    enabled: !!id,
  });
}

export function useTimeBlocks(date: string) {
  return useQuery({
    queryKey: qk.blocks(date),
    queryFn: () => api.getTimeBlocksForDay(date),
  });
}

export function useAllTimeBlocks(enabled = true) {
  return useQuery({
    queryKey: qk.blocks("all"),
    queryFn: () => api.listTimeBlocks(),
    enabled,
  });
}

export function useTimeBlocksForDates(dates: string[]) {
  const queries = useQueries({
    queries: dates.map((date) => ({
      queryKey: qk.blocks(date),
      queryFn: () => api.getTimeBlocksForDay(date),
      staleTime: 15_000,
    })),
  });
  return {
    data: queries.flatMap((query) => query.data ?? []),
    isLoading: queries.some((query) => query.isLoading),
    isError: queries.some((query) => query.isError),
    isFetching: queries.some((query) => query.isFetching),
    error: queries.find((query) => query.error)?.error ?? null,
    refetch: () =>
      Promise.all(
        queries
          .filter((query) => query.isError)
          .map((query) => query.refetch()),
      ),
  };
}

export function useTimeBlocksForRange(startDate: string, endDate: string) {
  return useQuery({
    queryKey: ["blocks", "range", startDate, endDate] as const,
    queryFn: () => api.getTimeBlocksForRange(startDate, endDate),
    staleTime: 15_000,
  });
}

export function useDailySummary(date: string) {
  return useQuery({
    queryKey: qk.summary(date),
    queryFn: () => api.getDailySummary(date),
    refetchInterval: 30_000,
  });
}













export function useTags() {
  return useQuery({ queryKey: qk.tags, queryFn: () => api.listTags() });
}

export function useProjects() {
  return useQuery({ queryKey: qk.projects, queryFn: () => api.listProjects() });
}

export function useScheduleRules(taskId: string, enabled = true) {
  return useQuery({
    queryKey: qk.rules(taskId),
    queryFn: () => api.listScheduleRules(taskId),
    enabled,
  });
}

export function useAppPreferences() {
  return useQuery({ queryKey: qk.preferences, queryFn: api.getAppPreferences });
}

export function useDockIconHidden() {
  return useQuery({ queryKey: qk.dockIconHidden, queryFn: api.getDockIconHidden });
}

export function useSetDockIconHidden() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (hidden: boolean) => api.setDockIconHidden(hidden),
    onSuccess: (hidden) => {
      qc.setQueryData(qk.dockIconHidden, hidden);
    },
    onError: mutationErrorHandler("程序坞图标设置失败"),
  });
}

function invalidateAgentSchedule(qc: ReturnType<typeof useQueryClient>) {
  qc.invalidateQueries({ queryKey: qk.plannedTasks });
  qc.invalidateQueries({ queryKey: qk.tasks });
  qc.invalidateQueries({ queryKey: ["blocks"] });
  qc.invalidateQueries({ queryKey: ["summary"] });
  qc.invalidateQueries({ queryKey: qk.operationHistory });
}

export function usePrepareAgentSchedule() {
  return useMutation({
    networkMode: "always",
    mutationFn: (changes: AgentScheduleChange[]) =>
      api.prepareAgentSchedule(changes),
  });
}

export function useApplyAgentSchedule() {
  const qc = useQueryClient();
  return useMutation({
    networkMode: "always",
    mutationFn: (proposalId: string) => api.applyAgentSchedule(proposalId),
    onSuccess: () => {
      invalidateAgentSchedule(qc);
      qc.invalidateQueries({ queryKey: qk.agentOperations });
    },
  });
}

export function useCancelAgentSchedule() {
  return useMutation({
    networkMode: "always",
    mutationFn: (proposalId: string) => api.cancelAgentSchedule(proposalId),
  });
}

export function useUndoAgentSchedule() {
  const qc = useQueryClient();
  return useMutation({
    networkMode: "always",
    mutationFn: (operationId: string) => api.undoAgentSchedule(operationId),
    onSuccess: () => {
      invalidateAgentSchedule(qc);
      qc.invalidateQueries({ queryKey: qk.agentOperations });
    },
  });
}

export function useReversibleAgentSchedules(enabled = true) {
  return useQuery({
    queryKey: qk.agentOperations,
    queryFn: api.listReversibleAgentSchedules,
    enabled,
  });
}

export function useOperationHistory(enabled = true) {
  return useQuery({
    queryKey: qk.operationHistory,
    queryFn: api.listOperationHistory,
    enabled,
  });
}





function invalidateTasks(qc: ReturnType<typeof useQueryClient>) {
  qc.invalidateQueries({ queryKey: qk.plannedTasks });
  qc.invalidateQueries({ queryKey: qk.tasks });
  qc.invalidateQueries({ queryKey: ["task"] });
  qc.invalidateQueries({ queryKey: qk.projects });
}

function invalidateSchedule(qc: ReturnType<typeof useQueryClient>) {
  qc.invalidateQueries({ queryKey: qk.plannedTasks });
  qc.invalidateQueries({ queryKey: ["blocks"] });
  qc.invalidateQueries({ queryKey: ["summary"] });
}

export function useCreateTask() {
  const qc = useQueryClient();
  return useMutation({
    networkMode: "always",
    mutationFn: (input: CreateTaskInput) => api.createTask(input),
    onSuccess: () => invalidateTasks(qc),
  });
}

export function useUpdateTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateTaskInput }) =>
      api.updateTask(id, input),
    onSuccess: (task, vars) => {
      // Keep the detail query current immediately. This matters when a detail
      // dialog is closed before its invalidated query has had a chance to
      // refetch, and avoids reopening a stale Markdown draft.
      qc.setQueryData(qk.task(vars.id), task);
      invalidateTasks(qc);
      qc.invalidateQueries({ queryKey: qk.task(vars.id) });
      qc.invalidateQueries({ queryKey: ["summary"] });
      qc.invalidateQueries({ queryKey: ["blocks"] });
    },
  });
}

export function useSetTaskCompleted() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, completed }: { id: string; completed: boolean }) =>
      api.setTaskCompleted(id, completed),
    onSuccess: () => {
      invalidateTasks(qc);
      invalidateSchedule(qc);
      qc.invalidateQueries({ queryKey: ["summary"] });
    },
  });
}

export function useReorderInboxTasks() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (taskIds: string[]) => api.reorderInboxTasks(taskIds),
    onSuccess: () => invalidateTasks(qc),
  });
}

export function useUpdateAppPreferences() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: AppPreferences) => api.updateAppPreferences(input),
    onSuccess: (preferences) => {
      qc.setQueryData(qk.preferences, preferences);
      return qc.invalidateQueries({ queryKey: qk.preferences });
    },
  });
}

export function useIcloudStatus() {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: qk.icloudStatus,
    queryFn: api.getIcloudStatus,
    // Polling only makes sense while sync is actually enabled. With sync off
    // (the default) the status cannot change on its own, so the poll would
    // only burn a query every ten seconds for nothing.
    refetchInterval: (status) =>
      status.state.data?.enabled ? 10_000 : false,
  });
  const lastImportedAt = query.data?.lastImportedAt;

  useEffect(() => {
    if (!lastImportedAt) return;
    invalidateTasks(qc);
    invalidateSchedule(qc);
    qc.invalidateQueries({ queryKey: qk.preferences });
  }, [lastImportedAt, qc]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    if ((window as any).__TAURI_INTERNALS__) {
      import("@tauri-apps/api/event")
        .then(({ listen }) =>
          listen("icloud://imported", () => {
            invalidateTasks(qc);
            invalidateSchedule(qc);
            qc.invalidateQueries({ queryKey: qk.preferences });
            qc.invalidateQueries({ queryKey: qk.icloudStatus });
          }),
        )
        .then((fn) => {
          unlisten = fn;
        })
        .catch(() => undefined);
    }
    return () => unlisten?.();
  }, [qc]);

  return query;
}

/**
 * Exposes the state of the in-app background scheduling scan.
 *
 * The scan used to swallow every failure, so a user whose auto-schedule
 * candidates stopped appearing had no way to tell why. Settings reads this
 * so the last failure (and the last successful scan) stays visible.
 */


export function useSetIcloudEnabled() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (enabled: boolean) => api.setIcloudEnabled(enabled),
    onError: mutationErrorHandler("切换 iCloud 同步失败"),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.icloudStatus });
    },
  });
}

export function useSyncNow() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.syncNow(),
    onError: mutationErrorHandler("立即同步失败"),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.icloudStatus });
      invalidateTasks(qc);
      invalidateSchedule(qc);
    },
  });
}

export function useRestoreDatabase() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (path: string) => api.restoreDatabase(path),
    onSuccess: () => {
      // A restored database replaces every domain table and preference.
      qc.invalidateQueries();
    },
  });
}

export function useSetTaskTags() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ taskId, tags }: { taskId: string; tags: string[] }) =>
      api.setTaskTags(taskId, tags),
    onSuccess: (_data, vars) => {
      invalidateTasks(qc);
      qc.invalidateQueries({ queryKey: qk.task(vars.taskId) });
      qc.invalidateQueries({ queryKey: qk.tags });
    },
  });
}

export function useCreateTimeBlock() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateTimeBlockInput) => api.createTimeBlock(input),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: qk.blocks(vars.startAt.slice(0, 10)) });
      invalidateTasks(qc);
      qc.invalidateQueries({ queryKey: qk.operationHistory });
      qc.invalidateQueries({ queryKey: qk.summary(vars.startAt.slice(0, 10)) });
    },
  });
}

export function useCreateScheduledTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateScheduledTaskInput) =>
      api.createScheduledTask(input),
    onSuccess: (result, input) => {
      invalidateTasks(qc);
      qc.invalidateQueries({ queryKey: qk.task(result.task.id) });
      qc.invalidateQueries({ queryKey: qk.blocks(input.startAt.slice(0, 10)) });
      qc.invalidateQueries({
        queryKey: qk.summary(input.startAt.slice(0, 10)),
      });
      if (result.scheduleRule)
        qc.invalidateQueries({ queryKey: qk.rules(result.task.id) });
    },
  });
}

export function useSetTaskProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ taskId, projectId, projectName }: { taskId: string; projectId: string | null; projectName?: string }) =>
      api.setTaskProject(taskId, projectId, projectName),
    onSuccess: (task, vars) => {
      qc.setQueryData(qk.task(vars.taskId), task);
      invalidateTasks(qc);
      qc.invalidateQueries({ queryKey: qk.task(vars.taskId) });
      qc.invalidateQueries({ queryKey: ["blocks"] });
      qc.invalidateQueries({ queryKey: ["summary"] });
    },
  });
}

export function useUserScheduleAction() {
  const qc = useQueryClient();
  return useMutation({
    networkMode: "always",
    mutationFn: (input: UserScheduleAction) =>
      api.applyUserScheduleAction(input),
    onSuccess: () => {
      invalidateSchedule(qc);
      invalidateTasks(qc);
      qc.invalidateQueries({ queryKey: qk.operationHistory });
    },
  });
}

export function useUndoUserScheduleAction() {
  const qc = useQueryClient();
  return useMutation({
    networkMode: "always",
    mutationFn: (operationId: string) =>
      api.undoUserScheduleAction(operationId),
    onSuccess: () => {
      invalidateSchedule(qc);
      invalidateTasks(qc);
      qc.invalidateQueries({ queryKey: qk.operationHistory });
    },
  });
}

export function useInsertTimeBlock() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      targetBlockId,
      insertedBlockId,
      insertedStartAt,
      insertedEndAt,
    }: {
      targetBlockId: string;
      insertedBlockId: string;
      insertedStartAt: string;
      insertedEndAt: string;
    }) =>
      api.insertTimeBlock(
        targetBlockId,
        insertedBlockId,
        insertedStartAt,
        insertedEndAt,
      ),
    onSuccess: () => invalidateSchedule(qc),
  });
}

export function useMergeSplitGroup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (groupId: string) => api.mergeSplitGroup(groupId),
    onSuccess: () => invalidateSchedule(qc),
  });
}

export function useUpdateTimeBlock() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      kind,
      status,
    }: {
      id: string;
      kind?: TimeBlockKind;
      status?: string;
    }) => api.updateTimeBlock(id, { kind, status }),
    onSuccess: () => invalidateSchedule(qc),
  });
}

function invalidateRulesAndSchedule(
  qc: ReturnType<typeof useQueryClient>,
  taskId: string,
) {
  qc.invalidateQueries({ queryKey: qk.rules(taskId) });
  invalidateSchedule(qc);
  invalidateTasks(qc);
}

export function useCreateScheduleRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ initialBlockId, ...input }: ScheduleRuleInput & { initialBlockId?: string }) =>
      api.createScheduleRule(input, initialBlockId),
    onSuccess: (_data, input) => invalidateRulesAndSchedule(qc, input.taskId),
  });
}

export function useUpdateScheduleRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: ScheduleRuleInput }) =>
      api.updateScheduleRule(id, input),
    onSuccess: (_data, vars) =>
      invalidateRulesAndSchedule(qc, vars.input.taskId),
  });
}

export function useDeleteScheduleRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id }: { id: string; taskId: string }) =>
      api.deleteScheduleRule(id),
    onSuccess: (_data, vars) => invalidateRulesAndSchedule(qc, vars.taskId),
  });
}

export function useCompletedTasks(){return useQuery({queryKey:[...qk.tasks,"completed-instances"],queryFn:api.listCompletedTasks});}
export function useRestoreTaskInstance(){const qc=useQueryClient();return useMutation({mutationFn:api.restoreTaskInstance,onSuccess:()=>{invalidateTasks(qc);invalidateSchedule(qc);}});}
