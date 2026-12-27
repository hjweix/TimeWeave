export const workspaceViews = { day: "日视图", "3day": "3 日视图", week: "周视图", month: "月视图" } as const;
export type WorkspaceView = keyof typeof workspaceViews;

export interface WorkspacePreferences {
  defaultView: WorkspaceView;
  sidebarOpen: boolean;
  agentLayout: "overlay" | "rail";
}

const storageKey = "timeweave.workspacePreferences";
export const defaultWorkspacePreferences: WorkspacePreferences = {
  defaultView: "day", sidebarOpen: true, agentLayout: "overlay",
};

export function readWorkspacePreferences(): WorkspacePreferences {
  try {
    const value = JSON.parse(localStorage.getItem(storageKey) ?? "{}");
    const layout = value?.agentLayout ?? localStorage.getItem("timeweave.agentLayout");
    return {
      defaultView: Object.prototype.hasOwnProperty.call(workspaceViews, value?.defaultView) ? value.defaultView : "day",
      sidebarOpen: typeof value?.sidebarOpen === "boolean" ? value.sidebarOpen : true,
      agentLayout: layout === "rail" ? "rail" : "overlay",
    };
  } catch {
    return defaultWorkspacePreferences;
  }
}

export function writeWorkspacePreferences(value: WorkspacePreferences) {
  localStorage.setItem(storageKey, JSON.stringify(value));
}
