import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Bot, CalendarDays, CheckCircle2, CloudUpload, DatabaseBackup, Keyboard, LoaderCircle, Monitor, Moon, Palette, PanelTop, Sun } from "lucide-react";
import { open } from "@tauri-apps/plugin-dialog";
import { api } from "../api";
import type { AgentLlmProvider, BackupPreview, LocalAgentStatus, TimeBlockKind } from "../types";
import {
  useAppPreferences,
  useDockIconHidden,
  useIcloudStatus,
  useRestoreDatabase,
  useSetIcloudEnabled,
  useSetDockIconHidden,
  useSyncNow,
  useUpdateAppPreferences,
} from "../hooks/useData";
import { Button } from "./ui/Button";
import { FormField } from "./ui/FormField";
import { DurationSelect } from "./ui/DurationSelect";
import { Input, Switch } from "./ui/FormControls";
import { Select } from "./ui/Select";
import { SegmentedControl, type SegmentedOption } from "./ui/SegmentedControl";
import { toast } from "sonner";
import { MotionItem, Presence } from "./ui/MotionPresence";
import { formatErrorMessage } from "../lib/errorMessage";
import { hasUnsavedAgentSettings } from "../lib/agentSettings";
import { ConfirmDialog } from "./ui/ConfirmDialog";
import { ErrorBoundary } from "./ui/ErrorBoundary";
import { ShortcutList } from "./ShortcutHelp";
import { cn } from "../lib/cn";
import { useThemePreference, type ThemePreference } from "../lib/theme";
import { TimelineDiagnosticsSettings } from "./TimelineDiagnosticsSettings";
import { RefreshCw } from "lucide-react";
import { UpdateSettings } from "./UpdateSettings";
import type { AppUpdates } from "../hooks/useAppUpdates";

const settingsPages = [
  { id: "defaults", label: "日程", icon: CalendarDays },
  { id: "appearance", label: "外观", icon: Palette },
  { id: "data", label: "数据与同步", icon: DatabaseBackup },
  { id: "agent", label: "Agent 模型", icon: Bot },
  { id: "shortcuts", label: "快捷键", icon: Keyboard },
  { id: "menubar", label: "菜单栏", icon: PanelTop },
  { id: "updates", label: "软件更新", icon: RefreshCw },
] as const;

const settingsRow = "flex flex-wrap items-center justify-between gap-3 border-t border-line py-3";

const appearanceOptions: readonly SegmentedOption<ThemePreference>[] = [
  { value: "light", label: "亮色", icon: Sun },
  { value: "dark", label: "暗色", icon: Moon },
  { value: "system", label: "跟随系统", icon: Monitor },
];

/**
 * Wraps the Settings body so the error boundary can contain a render
 * failure without taking the surrounding header and navigation down with it.
 */
function SettingsBody({ children }: { children: React.ReactNode }) {
  // Test-only hook: lets the E2E suite prove that the error boundary
  // contains a render failure without destroying the surrounding shell.
  // It is never set in the packaged app.
  if ((window as any).__TIMEWEAVE_TEST_THROW_IN_SETTINGS__) {
    throw new Error("设置页渲染失败（测试注入）");
  }
  return <>{children}</>;
}

import { defaultWorkspacePreferences, workspaceViews, type WorkspacePreferences, type WorkspaceView } from "../lib/workspacePreferences";

export function Settings({
  updates,
  updateRequest,
  onBack,
  onPrepareForRestore,
  workspacePreferences,
  onWorkspacePreferencesChange,
}: {
  onBack: () => void;
  updates: AppUpdates;
  updateRequest: number;
  onPrepareForRestore: () => Promise<void>;
  workspacePreferences: WorkspacePreferences;
  onWorkspacePreferencesChange: (next: WorkspacePreferences) => void;
}) {
  const preferences = useAppPreferences();
  const updatePreferences = useUpdateAppPreferences();
  const { preference: themePreference, resolved: resolvedTheme, setPreference: setThemePreference } = useThemePreference();
  const icloud = useIcloudStatus();
  const setIcloudEnabled = useSetIcloudEnabled();
  const syncNow = useSyncNow();
  const dockIcon = useDockIconHidden();
  const setDockIconHidden = useSetDockIconHidden();
  const restoreDatabase = useRestoreDatabase();
  const backupPicker = useRef<HTMLInputElement>(null);
  const sectionScrollRef = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState<(typeof settingsPages)[number]["id"]>("defaults");
  useEffect(() => {
    if (updateRequest) {
      setPage("updates");
      if (sectionScrollRef.current) sectionScrollRef.current.scrollTop = 0;
    }
  }, [updateRequest]);
  const [backupFeedback, setBackupFeedback] = useState<{ error?: boolean; message: string } | null>(null);
  const [agentSaveStatus, setAgentSaveStatus] = useState<{ error?: boolean; message: string } | null>(null);
  const [restoreFeedback, setRestoreFeedback] = useState<string | null>(null);
  const [restoreRevision, setRestoreRevision] = useState(0);
  const [databasePath, setDatabasePath] = useState("");
  const [duration, setDuration] = useState(60);
  const [kind, setKind] = useState<TimeBlockKind>("focus");
  const [llmProvider, setLlmProvider] = useState<AgentLlmProvider>("openai");
  const [llmEnabled, setLlmEnabled] = useState(false);
  const [baseUrl, setBaseUrl] = useState("http://localhost:11434/v1");
  const [apiKey, setApiKey] = useState("");
  const [apiKeyConfigured, setApiKeyConfigured] = useState<boolean | null>(null);
  const [model, setModel] = useState("qwen3.5:0.8b");
  const [testStatus, setTestStatus] = useState<{ kind: "success" | "error"; message: string } | null>(null);
  const [isTestingConnection, setIsTestingConnection] = useState(false);
  const [backupSelection, setBackupSelection] = useState<{ path: string; preview: BackupPreview } | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [pendingSettingsExit, setPendingSettingsExit] = useState<"back" | "restore" | null>(null);
  const [localAgentStatuses, setLocalAgentStatuses] = useState<LocalAgentStatus[] | null>(null);
  const [localAgentStatusError, setLocalAgentStatusError] = useState(false);
  const [isCheckingLocalAgentStatus, setIsCheckingLocalAgentStatus] = useState(false);

  useEffect(() => {
    api.getDatabasePath().then(setDatabasePath).catch(() => setDatabasePath("无法读取数据库位置"));
  }, []);

  async function checkLocalAgentStatus() {
    if (localAgentStatuses || isCheckingLocalAgentStatus) return;
    setIsCheckingLocalAgentStatus(true);
    setLocalAgentStatusError(false);
    try {
      setLocalAgentStatuses(await api.getLocalAgentStatus());
    } catch {
      setLocalAgentStatusError(true);
    } finally {
      setIsCheckingLocalAgentStatus(false);
    }
  }

  const saved = preferences.data;
  useEffect(() => {
    if (saved?.defaultDurationMinutes === undefined || saved.defaultTimeBlockKind === undefined) return;
    setDuration(saved.defaultDurationMinutes);
    setKind(saved.defaultTimeBlockKind);
  }, [saved?.defaultDurationMinutes, saved?.defaultTimeBlockKind, restoreRevision]);

  useEffect(() => {
    if (saved?.agentLlmProvider === undefined) return;
    setLlmProvider(saved.agentLlmProvider);
    setLlmEnabled(saved.agentLlmEnabled);
    setBaseUrl(saved.agentLlmBaseUrl);
    setApiKeyConfigured(saved.agentLlmApiKeyConfigured);
    setModel(saved.agentLlmModel);
  }, [saved?.agentLlmProvider, saved?.agentLlmEnabled, saved?.agentLlmBaseUrl, saved?.agentLlmApiKeyConfigured, saved?.agentLlmModel, restoreRevision]);

  const defaultSettingsDirty = preferences.data
    ? preferences.data.defaultDurationMinutes !== duration ||
      preferences.data.defaultTimeBlockKind !== kind
    : false;
  const agentSettingsDirty = preferences.data
    ? hasUnsavedAgentSettings(preferences.data, {
        provider: llmProvider,
        enabled: llmEnabled,
        baseUrl,
        model,
        apiKeyConfigured,
        apiKey,
      })
    : false;
  const hasUnsavedSettings = defaultSettingsDirty || agentSettingsDirty;

  async function saveDefaults() {
    if (!saved) return;
    try {
      await updatePreferences.mutateAsync({
        ...saved,
        defaultDurationMinutes: duration,
        defaultTimeBlockKind: kind,
      });
      toast.success("默认新建设置已保存");
    } catch (error) {
      toast.error("保存失败", { description: error instanceof Error ? error.message : "请检查设置" });
    }
  }

  async function backup() {
    setBackupFeedback(null);
    try {
      const path = await api.backupDatabase();
      setBackupFeedback({ message: `备份已保存 · ${path}` });
    } catch (error) {
      setBackupFeedback({ error: true, message: formatErrorMessage(error, "备份失败，请重试。") });
    }
  }

  async function inspectSelectedBackup(path: string) {
    setRestoreError(null);
    setRestoreFeedback(null);
    try {
      const preview = await api.inspectBackup(path);
      setBackupSelection({ path, preview });
    } catch (error) {
      setBackupSelection(null);
      setRestoreError(error instanceof Error ? error.message : String(error));
    }
  }

  async function chooseBackup() {
    if ((window as any).__TAURI_INTERNALS__) {
      const path = await open({
        title: "选择 TimeWeave 本地备份",
        multiple: false,
        directory: false,
        filters: [{ name: "SQLite 数据库", extensions: ["db", "sqlite", "sqlite3"] }],
      });
      if (typeof path === "string") await inspectSelectedBackup(path);
      return;
    }
    backupPicker.current?.click();
  }

  async function performRestore() {
    if (!backupSelection || restoreDatabase.isPending) return;
    setRestoreError(null);
    try {
      await onPrepareForRestore();
      const preRestoreBackup = await restoreDatabase.mutateAsync(backupSelection.path);
      setBackupSelection(null);
      setApiKey("");
      setTestStatus(null);
      setAgentSaveStatus(null);
      await preferences.refetch();
      setRestoreRevision((revision) => revision + 1);
      setRestoreFeedback(`备份恢复完成 · 恢复前数据库备份：${preRestoreBackup}`);
    } catch (error) {
      setRestoreError(formatErrorMessage(error, "恢复失败，请重试。"));
    }
  }

  async function confirmRestore() {
    if (!backupSelection || restoreDatabase.isPending) return;
    if (hasUnsavedSettings) {
      setPendingSettingsExit("restore");
      return;
    }
    await performRestore();
  }

  async function saveAgent() {
    if (!saved) return;
    setAgentSaveStatus(null);
    try {
      if (apiKey) {
        await api.setAgentApiKey(apiKey);
        setApiKey("");
        setApiKeyConfigured(true);
      }
      await updatePreferences.mutateAsync({
        ...saved,
        agentLlmProvider: llmProvider,
        agentLlmEnabled: llmEnabled,
        agentLlmBaseUrl: baseUrl,
        agentLlmApiKeyConfigured: apiKeyConfigured || !!apiKey,
        agentLlmModel: model,
      });
      setAgentSaveStatus({ message: "Agent 模型设置已保存" });
    } catch (error) {
      setAgentSaveStatus({ error: true, message: formatErrorMessage(error, "保存失败，请检查设置。") });
    }
  }

  async function clearAgentApiKey() {
    try {
      await api.clearAgentApiKey();
      setApiKey("");
      setApiKeyConfigured(false);
      await preferences.refetch();
      toast.success("已从本机 Keychain 清除 API Key");
    } catch (error) {
      toast.error("清除失败", { description: error instanceof Error ? error.message : "请重试" });
    }
  }

  async function testConnection() {
    setTestStatus(null);
    if (hasUnsavedAgentSettings(preferences.data, {
      provider: llmProvider,
      enabled: llmEnabled,
      baseUrl,
      model,
      apiKeyConfigured,
      apiKey,
    })) {
      setTestStatus({ kind: "error", message: "当前 Agent 设置尚未保存，请先保存后再测试。" });
      return;
    }
    setIsTestingConnection(true);
    try {
      await api.testAgentConnection();
      setTestStatus({ kind: "success", message: "连接及日程工具可用" });
    } catch (error) {
      setTestStatus({
        kind: "error",
        message: formatErrorMessage(error, "连接失败，请检查 Base URL、模型服务状态与 API Key 设置后重试。"),
      });
    } finally {
      setIsTestingConnection(false);
    }
  }

  function handleProviderChange(value: string) {
    setTestStatus(null);
    const next = value as AgentLlmProvider;
    setLlmProvider(next);
    if (next === "openai" && !baseUrl) {
      setBaseUrl("https://api.openai.com/v1");
    } else if (next === "anthropic" && !baseUrl) {
      setBaseUrl("");
    } else if (next === "ollama" && !baseUrl) {
      setBaseUrl("http://localhost:11434/v1");
    }
    if (next === "anthropic" && !model) {
      setModel("claude-sonnet-4-5");
    } else if (next === "ollama" && !model) {
      setModel("qwen3.5:0.8b");
    }
  }

  function icloudStatusText(): string {
    const status = icloud.data;
    if (!status) return "读取中…";
    if (!status.enabled) return "已关闭";
    if (!status.available) return status.reason ?? "iCloud 不可用";
    if (status.lastError) return `上次同步失败：${status.lastError}`;
    if (status.lastSyncedAt) {
      const time = new Date(status.lastSyncedAt).toLocaleTimeString("zh-CN", {
        hour: "2-digit",
        minute: "2-digit",
      });
      return `已同步 ${time}`;
    }
    return "等待首次同步…";
  }

  function handleBack() {
    if (hasUnsavedSettings) {
      setPendingSettingsExit("back");
      return;
    }
    onBack();
  }

  async function confirmSettingsExit() {
    const action = pendingSettingsExit;
    setPendingSettingsExit(null);
    if (action === "restore") await performRestore();
    else if (action === "back") onBack();
  }

  const agentSettingsSection = (
    <section id="settings-agent">
      <div className="mb-4">
        <h3 className="text-sm font-semibold text-ink">模型连接</h3>
        <p className="mt-1 text-xs text-ink-faint">配置日程 Agent 的连接方式；它提出的变更仍需你在应用中确认。</p>
      </div>
      <details className="mb-4 rounded-lg border border-line bg-bg px-3 py-2.5 text-xs" onToggle={(event) => { if (event.currentTarget.open) void checkLocalAgentStatus(); }}>
        <summary className="cursor-pointer font-medium text-ink">本机 Agent 连接诊断</summary>
        <div data-agent-local-diagnostics className="mt-2 space-y-2 text-ink-muted">
          {localAgentStatuses ? (
            localAgentStatuses.map((status) => {
              const name = status.id === "claude" ? "Claude Code" : "Codex";
              const installation = status.installed ? `已安装${status.version ? ` · ${status.version}` : ""}` : "未检测到命令行";
              const authentication = status.authenticated === true ? "CLI 显示已登录" : status.authenticated === false ? "CLI 显示未登录" : status.installed ? "无法读取登录状态" : "登录状态未知";
              const adapter = status.usableInTimeweave
                ? "可在 TimeWeave 中使用"
                : "尚未通过 TimeWeave 工具权限验证";
              return <div key={status.id} className="flex flex-wrap gap-x-1"><span className="font-medium text-ink">{name}：</span><span>{installation} · {authentication} · {adapter}</span></div>;
            })
          ) : localAgentStatusError ? (
            <div>无法读取本机 Agent 状态；本机接入暂不可用。</div>
          ) : !isCheckingLocalAgentStatus ? (
            <div>展开诊断后才会检查本机 CLI 安装和登录状态。</div>
          ) : (
            <div>正在检查本机安装与登录状态…</div>
          )}
          <div className="text-[11px] text-ink-muted">仅读取 CLI 版本和登录状态，不读取或展示凭据。可用的本机 Agent 只接收日程工具，会话不会保存到 CLI 历史。</div>
        </div>
      </details>
      <div className={settingsRow}>
        <div>
          <div className="text-sm font-medium text-ink">启用 LLM Agent</div>
          <div className="mt-0.5 text-xs text-ink-muted">默认不发送 Markdown 正文；可在对话结果中按任务单独授权</div>
        </div>
        <Switch checked={llmEnabled} ariaLabel="启用 LLM Agent" onCheckedChange={(checked) => { setLlmEnabled(checked); setTestStatus(null); }} />
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <FormField label="模型服务商">
          <Select
            value={llmProvider}
            onValueChange={handleProviderChange}
            options={[
              { value: "openai", label: "OpenAI 兼容", group: "远程模型", tone: "accent" },
              { value: "anthropic", label: "Anthropic Claude", group: "远程模型", tone: "neutral" },
              { value: "ollama", label: "Ollama", group: "本机模型", tone: "success" },
              { value: "claude-code", label: "Claude Code", group: "本机 CLI Agent", tone: "success", disabled: !localAgentStatuses?.some((status) => status.id === "claude" && status.installed && status.usableInTimeweave) },
              { value: "codex", label: "Codex", group: "本机 CLI Agent", tone: "success", disabled: !localAgentStatuses?.some((status) => status.id === "codex" && status.installed && status.usableInTimeweave) },
            ]}
            ariaLabel="Agent 模型服务商"
          />
        </FormField>
        <div className="-mt-1 text-[11px] leading-relaxed text-ink-muted sm:col-span-2">
          本机 Agent 只有通过日程工具权限验证后才可选择；展开上方“本机 Agent 连接诊断”可查看检测结果。
        </div>
        <Presence>
          {llmProvider !== "anthropic" && llmProvider !== "claude-code" && llmProvider !== "codex" && (
            <MotionItem key="base-url">
              <FormField label="Base URL"><Input value={baseUrl} onChange={(event) => { setBaseUrl(event.target.value); setTestStatus(null); }} placeholder="http://localhost:11434/v1" /></FormField>
            </MotionItem>
          )}
        </Presence>
        {llmProvider !== "claude-code" && llmProvider !== "codex" && <>
          <FormField label="模型"><Input value={model} onChange={(event) => { setModel(event.target.value); setTestStatus(null); }} placeholder="qwen3.5:0.8b" /></FormField>
          <FormField label="API Key（本机可留空）"><Input type="password" value={apiKey} onChange={(event) => { setApiKey(event.target.value); setTestStatus(null); }} placeholder={apiKeyConfigured === true ? "Key 已保存在本机；输入新 Key 可替换" : "输入 API Key"} /></FormField>
        </>}
      </div>
      <div className="mt-2 text-[11px] text-ink-muted">
        {llmProvider === "claude-code" || llmProvider === "codex"
          ? `复用本机 ${llmProvider === "codex" ? "Codex" : "Claude Code"} 登录，不读取或复制凭据；TimeWeave 只开放查询、空档和方案工具。`
          : "Key 仅在你点击保存后写入本机安全存储。打开应用和设置时不会读取；只有测试连接或发送远程请求时才读取。留空会保留已有 Key。"}
      </div>
      {llmProvider !== "claude-code" && llmProvider !== "codex" && <div className="mt-1 text-[11px] text-ink-faint">
        {apiKeyConfigured === true ? "API Key：已保存。" : apiKeyConfigured === false ? "API Key：未保存。" : "API Key：状态未知；为避免访问钥匙串，应用不会自动检查。"}
      </div>}
      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-4">
        <Button size="sm" onClick={saveAgent} disabled={!saved || updatePreferences.isPending}>{updatePreferences.isPending ? "保存中…" : "保存 Agent 设置"}</Button>
        <Button size="sm" variant="outline" onClick={testConnection} disabled={isTestingConnection} aria-busy={isTestingConnection} className={testStatus?.kind === "success" ? "text-success shadow-[0_0_0_1px_var(--hairline-success),0_1px_2px_var(--shadow-drop-05)]" : undefined}>
          {isTestingConnection ? <LoaderCircle className="h-3.5 w-3.5 motion-safe:animate-spin" aria-hidden="true" /> : null}
          {!isTestingConnection && testStatus?.kind === "success" ? <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> : null}
          <span aria-live="polite">{isTestingConnection ? "正在测试…" : testStatus?.kind === "success" ? "连接成功" : "测试连接和日程工具"}</span>
        </Button>
        {apiKeyConfigured !== false && <Button size="sm" variant="ghost" onClick={() => void clearAgentApiKey()}>清除 Key</Button>}
        {agentSettingsDirty && <span role="status" aria-live="polite" className="text-xs font-medium text-ink-muted">Agent 设置有未保存更改</span>}
        <Presence>
          {testStatus?.kind === "error" && <MotionItem key={`${testStatus.kind}-${testStatus.message}`} className="text-xs text-danger" role="alert">{testStatus.message}</MotionItem>}
        </Presence>
      </div>
      {agentSaveStatus && (agentSaveStatus.error || !agentSettingsDirty) && (
        <p role={agentSaveStatus.error ? "alert" : "status"} className={cn("mt-2 text-xs", agentSaveStatus.error ? "text-danger" : "text-success")}>{agentSaveStatus.message}</p>
      )}
    </section>
  );

  const icloudSection = (
    <section id="settings-icloud">
      <div className="mb-3">
          <h3 className="text-sm font-semibold text-ink">iCloud 同步</h3>
          <p className="mt-1 text-xs text-ink-faint">可选快照同步默认关闭。开启后写入 iCloud Drive 的 TimeWeave 文件夹；整库以最后写入快照为准，导入前自动备份本地版本。</p>
      </div>
      <div className={settingsRow}>
        <div>
          <div className="text-sm font-medium text-ink">启用 iCloud 同步</div>
          <div className="mt-0.5 text-xs text-ink-faint">快照包含任务、日程与非敏感设置，不包含 Agent API Key</div>
        </div>
        <Switch checked={icloud.data?.enabled ?? false} ariaLabel="启用 iCloud 同步" onCheckedChange={(checked) => setIcloudEnabled.mutate(checked)} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line py-3 text-xs">
        <span className={icloud.data?.lastError ? "text-danger" : "text-ink-muted"}>{icloudStatusText()}</span>
        <Button variant="secondary" size="sm" onClick={() => syncNow.mutate()} disabled={!icloud.data?.enabled || syncNow.isPending}>
          <CloudUpload className="h-4 w-4" />{syncNow.isPending ? "同步中…" : "立即同步"}
        </Button>
      </div>
      <Presence>
        {icloud.data?.remoteDir && <MotionItem key="icloud-path" className="mt-2 rounded-lg bg-surface-2 px-3 py-2 font-mono text-[11px] leading-relaxed text-ink-muted break-all">{icloud.data.remoteDir}</MotionItem>}
      </Presence>
    </section>
  );

  return (
    <main className="flex h-full flex-1 flex-col bg-bg">
      <header className="app-chrome-header flex h-14 shrink-0 items-center gap-4 border-b border-line bg-surface-2/60 pr-5">
        <Button data-settings-back variant="ghost" size="xs" onClick={handleBack} disabled={updatePreferences.isPending || restoreDatabase.isPending}>
          <ArrowLeft size={14} aria-hidden="true" />返回日程
        </Button>
        <div className="border-l border-line pl-4">
          <h1 className="text-sm font-semibold text-ink">设置</h1>
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
      <nav aria-label="设置分区" className="w-36 shrink-0 border-r border-line bg-bg p-2 sm:w-[200px] sm:p-3">
        {settingsPages.map(({ id, label, icon: Icon }) => {
          const dirty = (id === "defaults" && defaultSettingsDirty) || (id === "agent" && agentSettingsDirty);
          return (
            <button
              key={id}
              type="button"
              aria-current={page === id ? "page" : undefined}
              onClick={() => {
                if (page === id) return;
                if (sectionScrollRef.current) sectionScrollRef.current.scrollTop = 0;
                setPage(id);
              }}
              className={cn("mb-1 flex min-h-10 w-full items-center gap-2 rounded-lg px-3 text-left text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent", page === id ? "bg-accent/10 text-accent" : "text-ink-muted hover:bg-surface-2 hover:text-ink")}
            >
              <Icon size={16} className="shrink-0" aria-hidden="true" />
              <span>{label}</span>
              {id === "updates" && updates.version && <span aria-label="有可用更新" className="ml-auto size-2 rounded-full bg-accent" />}
              {dirty && <><span aria-hidden="true" className="ml-auto size-1.5 shrink-0 rounded-full bg-accent" /><span className="sr-only">有未保存更改</span></>}
            </button>
          );
        })}
      </nav>
      <ErrorBoundary label="设置">
      <SettingsBody>
      <div ref={sectionScrollRef} role="region" aria-labelledby="settings-page-title" className="min-w-0 flex-1 overflow-y-auto bg-surface">
        <div className="max-w-[820px] px-4 py-6 sm:px-8 sm:py-8">
        <h2 id="settings-page-title" className="mb-6 text-2xl font-semibold text-ink">{settingsPages.find(({ id }) => id === page)?.label}</h2>
        {page === "updates" && <UpdateSettings updates={updates} blocked={hasUnsavedSettings || updatePreferences.isPending || restoreDatabase.isPending || syncNow.isPending} />}
        {page === "defaults" && <section id="settings-defaults">
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-ink">新建日程默认值</h3>
            <p className="mt-1 text-xs text-ink-faint">仅作为快速新建的初始值，不会修改已有安排。</p>
          </div>
          <div>
            <FormField label="默认时长" className="border-t border-line py-3 sm:grid sm:grid-cols-[1fr_220px] sm:items-center [&>span]:text-sm [&>span]:text-ink">
              <DurationSelect
                value={duration}
                onChange={(value) => setDuration(value ?? 60)}
                ariaLabel="默认新建时长"
              />
            </FormField>
            <FormField label="默认类型" className="border-t border-line py-3 sm:grid sm:grid-cols-[1fr_220px] sm:items-center [&>span]:text-sm [&>span]:text-ink">
              <Select
                value={kind}
                onValueChange={(value) => setKind(value as TimeBlockKind)}
                options={[{ value: "focus", label: "专注", tone: "accent" }, { value: "meeting", label: "会议", tone: "warning" }, { value: "interruption", label: "中断", tone: "danger" }, { value: "break", label: "休息", tone: "success" }, { value: "routine", label: "日常", tone: "neutral" }]}
                ariaLabel="默认新建类型"
              />
            </FormField>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-2 border-t border-line pt-4">
            {defaultSettingsDirty && <span role="status" aria-live="polite" className="text-xs font-medium text-ink-muted">默认设置有未保存更改</span>}
            <Button size="sm" onClick={saveDefaults} disabled={!saved || updatePreferences.isPending}>
              {updatePreferences.isPending ? "保存中…" : "保存默认值"}
            </Button>
          </div>
        </section>}

        {page === "appearance" && <section id="settings-appearance">
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-ink">界面外观</h3>
            <p className="mt-1 text-xs text-ink-faint">选择亮色或暗色界面，或跟随系统外观。切换立即生效，并保存在这台设备上。</p>
          </div>
          <div className={settingsRow}>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium text-ink">外观</div>
              <div className="mt-0.5 text-xs text-ink-faint">
                当前显示：{resolvedTheme === "dark" ? "暗色" : "亮色"}
                {themePreference === "system" ? "（跟随系统）" : ""}
              </div>
            </div>
            <SegmentedControl
              ariaLabel="界面外观"
              value={themePreference}
              onValueChange={setThemePreference}
              options={appearanceOptions}
            />
          </div>
          <h3 className="mb-2 mt-6 text-sm font-semibold text-ink">工作区</h3>
          <label className={settingsRow}>
            <span className="text-sm">默认日历视图</span>
            <select className="rounded-md border border-line bg-surface px-2 py-1"
              value={workspacePreferences.defaultView}
              onChange={(event) => onWorkspacePreferencesChange({ ...workspacePreferences, defaultView: event.target.value as WorkspaceView })}>
              {Object.entries(workspaceViews).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label className={settingsRow}>
            <span className="text-sm">启动时展开任务侧栏</span>
            <input type="checkbox" checked={workspacePreferences.sidebarOpen}
              onChange={(event) => onWorkspacePreferencesChange({ ...workspacePreferences, sidebarOpen: event.target.checked })} />
          </label>
          <label className={settingsRow}>
            <span className="text-sm">Agent 面板布局</span>
            <select className="rounded-md border border-line bg-surface px-2 py-1"
              value={workspacePreferences.agentLayout}
              onChange={(event) => onWorkspacePreferencesChange({ ...workspacePreferences, agentLayout: event.target.value === "rail" ? "rail" : "overlay" })}>
              <option value="overlay">独立浮层</option>
              <option value="rail">宽窗共用右栏</option>
            </select>
          </label>
          <div className="mt-3 flex justify-end">
            <Button variant="ghost" size="sm" onClick={() => onWorkspacePreferencesChange(defaultWorkspacePreferences)}>恢复工作区默认值</Button>
          </div>
        </section>}

        {page === "data" && <div className="space-y-6">
        <TimelineDiagnosticsSettings />
        <section id="settings-data">
          <h3 className="mb-3 text-sm font-semibold text-ink">本地备份</h3>
          <details className="border-t border-line py-3 text-sm">
            <summary className="cursor-pointer rounded-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">存储位置</summary>
            <p className="mt-2 break-all font-mono text-xs text-ink-muted">{databasePath || "读取中…"}</p>
          </details>
          <div className={settingsRow}>
            <span className="text-sm">创建本地备份</span>
            <Button variant="outline" size="sm" onClick={backup}>立即备份</Button>
          </div>
          {backupFeedback && <p role={backupFeedback.error ? "alert" : "status"} className={cn("break-all text-xs", backupFeedback.error ? "text-danger" : "text-ink-muted")}>{backupFeedback.message}</p>}
        </section>
        {icloudSection}
        <section aria-labelledby="settings-restore-title">
          <h3 id="settings-restore-title" className="mb-3 text-sm font-semibold text-ink">从备份恢复</h3>
          <input
            ref={backupPicker}
            type="file"
            accept=".db,.sqlite,.sqlite3"
            className="hidden"
            aria-label="选择 TimeWeave 本地备份"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) void inspectSelectedBackup(file.name);
            }}
          />
          <div className="border-t border-line pt-3">
            <p className="text-xs text-ink-faint">恢复会整体替换任务、日程、重复规则、标签和偏好。应用会先备份当前数据库，保留本机 API Key，并在恢复后关闭 iCloud 同步。</p>
            <Button variant="outline" size="sm" className="mt-3" onClick={() => void chooseBackup()} disabled={restoreDatabase.isPending}>
              <DatabaseBackup className="h-4 w-4" />
              选择备份并预览
            </Button>
            {restoreError && <p role="alert" className="mt-3 rounded-md bg-danger/10 px-3 py-2 text-xs text-danger">备份无法恢复：{restoreError}</p>}
            {restoreFeedback && <p role="status" className="mt-3 break-all text-xs text-ink-muted">{restoreFeedback}</p>}
            {backupSelection && (
              <div className="mt-3 rounded-lg border border-line bg-surface-2 p-3">
                <div className="text-sm font-medium text-ink">备份文件：{backupSelection.preview.fileName}</div>
                <div className="mt-1 break-all font-mono text-[11px] text-ink-muted">{backupSelection.path}</div>
                <p className="mt-2 text-xs text-ink-muted">
                  文件修改时间：{backupSelection.preview.modifiedAt ? new Date(backupSelection.preview.modifiedAt).toLocaleString("zh-CN") : "不可读取"} · SQLite 完整性检查通过 · Schema {backupSelection.preview.schemaVersion}
                </p>
                <p className="mt-2 text-xs leading-relaxed text-ink">
                  包含 {backupSelection.preview.dataSummary.taskCount} 个任务、{backupSelection.preview.dataSummary.timeBlockCount} 条日程、{backupSelection.preview.dataSummary.scheduleRuleCount} 条重复规则、{backupSelection.preview.dataSummary.projectCount} 个项目和 {backupSelection.preview.dataSummary.tagCount} 个标签。
                </p>
                <p className="mt-3 rounded-md bg-danger/10 px-3 py-2 text-xs leading-relaxed text-danger">
                  确认后将替换本机全部任务、日程、重复规则、标签和偏好；本机 API Key 会保留，iCloud 同步将关闭。
                </p>
                <div className="mt-3 flex items-center gap-2">
                  <Button size="sm" variant="destructive" onClick={() => void confirmRestore()} disabled={restoreDatabase.isPending}>
                    {restoreDatabase.isPending ? "正在恢复…" : "确认并替换整库"}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => { setBackupSelection(null); setRestoreError(null); }} disabled={restoreDatabase.isPending}>取消</Button>
                </div>
              </div>
            )}
          </div>
        </section>
        </div>}
        {page === "agent" && agentSettingsSection}
        {page === "shortcuts" && <section id="settings-shortcuts">
          <div className="mb-4">
            <p className="mt-1 text-xs text-ink-faint">时间轴与视图快捷键只在日程视图生效。文本撤销和光标移动保留给编辑器；输入法组字期间快捷键暂停。</p>
          </div>
          <ShortcutList />
        </section>}
        {page === "menubar" && <section id="settings-menubar">
          <div className="mb-4">
              <h3 className="text-sm font-semibold text-ink">程序坞</h3>
              <p className="mt-1 text-xs text-ink-faint">TimeWeave 常驻菜单栏：点击菜单栏图标可以打开今天的任务小窗，小窗里可以打开完整窗口或退出应用。</p>
          </div>
          <div className={settingsRow}>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium text-ink">隐藏程序坞图标</div>
              <div className="mt-0.5 text-xs text-ink-faint">开启后程序坞不再保留 TimeWeave 图标，应用只在菜单栏运行；关闭后程序坞图标重新出现，点击它可以重新打开主窗口。</div>
            </div>
            <Switch
              checked={dockIcon.data ?? false}
              ariaLabel="隐藏程序坞图标"
              disabled={setDockIconHidden.isPending}
              onCheckedChange={(checked) => setDockIconHidden.mutate(checked)}
            />
          </div>
        </section>}
        </div>
      </div>
      </SettingsBody>
      </ErrorBoundary>
      </div>
      <ConfirmDialog
        open={pendingSettingsExit !== null}
        onOpenChange={(open) => { if (!open) setPendingSettingsExit(null); }}
        title={pendingSettingsExit === "restore" ? "恢复会放弃未保存设置" : "尚有未保存的设置"}
        description={pendingSettingsExit === "restore"
          ? "继续恢复会丢弃当前未保存的默认值、Agent 配置和新输入的 API Key；只保留此前已存入本机 Keychain 的 API Key，并关闭 iCloud。"
          : "返回日程会放弃已修改的默认值或 Agent 配置，包括刚输入但尚未保存的 API Key。"}
        confirmLabel={pendingSettingsExit === "restore" ? "放弃草稿并继续恢复" : "放弃并返回"}
        onConfirm={confirmSettingsExit}
      />
    </main>
  );
}
