import { useRef, useState } from "react";
import type { Task, TimeBlock } from "../types";

export type SchedulePreviewInitial = {
  date?: string;
  duration?: number;
  windowStart?: string;
  windowEnd?: string;
};

export function useSchedulePreviewCoordinator() {
  const [autoTask, setAutoTask] = useState<Task | null>(null);
  const [agentPreview, setAgentPreview] = useState(false);
  const [agentCreateTask, setAgentCreateTask] = useState(false);
  const [agentEditBlock, setAgentEditBlock] = useState<TimeBlock | null>(null);
  const [agentPanelOpen, setAgentPanelOpen] = useState(false);
  const [agentResetKey, setAgentResetKey] = useState(0);
  const agentInitial = useRef<SchedulePreviewInitial | null>(null);
  const confirmedRef = useRef(false);

  function clearPreview() {
    setAutoTask(null);
    agentInitial.current = null;
    setAgentPreview(false);
    setAgentCreateTask(false);
    setAgentEditBlock(null);
  }

  function openAgentPreview(task: Task, initial: SchedulePreviewInitial, options?: { createTask?: boolean; editBlock?: TimeBlock }) {
    confirmedRef.current = false;
    agentInitial.current = initial;
    setAgentPreview(true);
    setAgentCreateTask(options?.createTask ?? false);
    setAgentEditBlock(options?.editBlock ?? null);
    setAutoTask(task);
  }

  function handleScheduleDialogOpenChange(open: boolean) {
    if (!open && autoTask && !confirmedRef.current) clearPreview();
  }

  function handleScheduleConfirmed() {
    confirmedRef.current = true;
    clearPreview();
    setAgentPanelOpen(false);
    setAgentResetKey((key) => key + 1);
  }

  return {
    autoTask,
    agentPreview,
    agentCreateTask,
    agentEditBlock,
    agentPanelOpen,
    agentResetKey,
    initial: agentInitial.current ?? undefined,
    openAgentPreview,
    setAgentPanelOpen,
    handleScheduleDialogOpenChange,
    handleScheduleConfirmed,
  };
}
