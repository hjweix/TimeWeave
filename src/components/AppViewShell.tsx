import type { ReactNode } from "react";
import { AgentLauncherButton, AgentPanelHost } from "./AgentLauncher";
import { ScheduleTaskDialog } from "./ScheduleTaskDialog";
import type { SchedulePreviewInitial } from "../hooks/useSchedulePreviewCoordinator";
import type { Task, TimeBlock } from "../types";

/**
 * The shell every application view shares.
 *
 * Each view used to repeat the same `AgentLauncher` + `ScheduleTaskDialog`
 * block, which meant a change to either one had to be made in four places.
 * This component owns that block once; the views only supply their own
 * content.
 */
export interface AppViewShellProps {
  /** Whether the Agent launcher is available in this view. */
  showAgent?: boolean;
  /** The view content. */
  children: ReactNode;
  /** The tasks the Agent panel may schedule. */
  tasks: Task[];
  /** How many tasks are short on space today. */
  /** Whether the Agent panel is open. */
  agentPanelOpen: boolean;
  /** Where the Agent panel is placed. */
  agentSurface?: "overlay" | "rail";
  /** Whether the Agent panel is mounted but not the pane in front. */
  agentPanelHidden?: boolean;
  agentContext?: { date: string; task?: Pick<Task, "id" | "title"> };
  /** Called when the Agent panel asks to be opened or closed. */
  onAgentPanelOpenChange: (open: boolean) => void;
  /** Forces the Agent panel to reset when it changes. */
  agentResetKey: number;
  /** Called when the Agent panel wants to schedule a task. */
  onAgentPreview: (
    task: Task,
    initial: SchedulePreviewInitial & { kind?: TimeBlock["kind"] },
    options?: { createTask?: boolean; editBlock?: TimeBlock },
  ) => void;
  /** The task the schedule dialog is editing. */
  scheduleTask: Task | null;
  /** Called when the schedule dialog opens or closes. */
  onScheduleDialogOpenChange: (open: boolean) => void;
  /** The initial values of the schedule dialog. */
  scheduleInitial?: SchedulePreviewInitial & { kind?: TimeBlock["kind"] };
  /** Whether the dialog is previewing an Agent proposal. */
  agentPreview: boolean;
  /** Whether the dialog creates a task instead of editing one. */
  agentCreateTask: boolean;
  /** The block the dialog edits, when it edits an existing block. */
  agentEditBlock: TimeBlock | null;
  /** Called after a schedule was confirmed. */
  onScheduleConfirmed: () => void;
  onUndoableOperation: (id: string) => void;
}

export function AppViewShell({
  children,
  showAgent = true,
  tasks,
  agentPanelOpen,
  agentSurface,
  agentPanelHidden,
  agentContext,
  onAgentPanelOpenChange,
  agentResetKey,
  onAgentPreview,
  scheduleTask,
  onScheduleDialogOpenChange,
  scheduleInitial,
  agentPreview,
  agentCreateTask,
  agentEditBlock,
  onScheduleConfirmed,
  onUndoableOperation,
}: AppViewShellProps) {
  return (
    <div className="flex h-screen flex-col">
      {children}
      <AgentOverlays
        showAgent={showAgent}
        tasks={tasks}
        agentPanelOpen={agentPanelOpen}
        agentSurface={agentSurface}
        agentPanelHidden={agentPanelHidden}
        agentContext={agentContext}
        onAgentPanelOpenChange={onAgentPanelOpenChange}
        agentResetKey={agentResetKey}
        onAgentPreview={onAgentPreview}
        scheduleTask={scheduleTask}
        onScheduleDialogOpenChange={onScheduleDialogOpenChange}
        scheduleInitial={scheduleInitial}
        agentPreview={agentPreview}
        agentCreateTask={agentCreateTask}
        agentEditBlock={agentEditBlock}
        onScheduleConfirmed={onScheduleConfirmed}
        onUndoableOperation={onUndoableOperation}
      />
    </div>
  );
}

/**
 * The Agent launcher and the schedule dialog.
 *
 * Every view needs both, but they sit in different places in the DOM: the
 * timeline view nests them inside its own scroll container, while the other
 * views put them at the end of a plain column. Keeping the two components in
 * one place means a change to either applies everywhere.
 */
export function AgentOverlays({
  showAgent = true,
  tasks,
  agentPanelOpen,
  agentSurface = "overlay",
  agentPanelHidden,
  agentContext,
  onAgentPanelOpenChange,
  agentResetKey,
  onAgentPreview,
  scheduleTask,
  onScheduleDialogOpenChange,
  scheduleInitial,
  agentPreview,
  agentCreateTask,
  agentEditBlock,
  onScheduleConfirmed,
  onUndoableOperation,
}: Omit<AppViewShellProps, "children">) {
  return (
    <>
      {showAgent && (
        <>
          <AgentLauncherButton
            open={agentPanelOpen}
            onOpenChange={onAgentPanelOpenChange}
          />
          {agentSurface === "overlay" && (
            <AgentPanelHost
              tasks={tasks}
              open={agentPanelOpen}
              hidden={agentPanelHidden}
              context={agentContext}
              surface="overlay"
              onOpenChange={onAgentPanelOpenChange}
              resetKey={agentResetKey}
              onPreview={onAgentPreview}
            />
          )}
        </>
      )}
      <ScheduleTaskDialog
        task={scheduleTask}
        open={!!scheduleTask}
        onOpenChange={onScheduleDialogOpenChange}
        initial={scheduleInitial}
        agentPreview={agentPreview}
        createTask={agentCreateTask}
        editBlock={agentEditBlock}
        onConfirmed={onScheduleConfirmed}
        onUndoableOperation={onUndoableOperation}
      />
    </>
  );
}
