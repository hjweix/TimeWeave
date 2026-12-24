import { useState } from "react";
import { version } from "../../package.json";
import type { AppUpdates } from "../hooks/useAppUpdates";
import { Button } from "./ui/Button";
import { Switch } from "./ui/FormControls";
import { ConfirmDialog } from "./ui/ConfirmDialog";

export function UpdateSettings({ updates, blocked }: { updates: AppUpdates; blocked: boolean }) {
  const [confirm, setConfirm] = useState(false);
  if (updates.preview) return <p className="text-sm text-ink-muted">请在打包后的 TimeWeave 应用中检查更新。</p>;
  const { phase, progress, error } = updates;
  const ready = phase === "ready" || phase === "installed";
  const messages = {
    idle: "随时可以手动检查更新。",
    checking: "正在检查更新…",
    current: "已是最新版本",
    available: "发现新版本 " + updates.version,
    downloading: progress == null ? "正在下载并验证更新…" : "正在下载 " + progress + "%",
    ready: "版本 " + updates.version + " 已通过验证，重启即可完成更新。",
    installing: "正在安装并重启，请勿退出应用…",
    installed: "更新已安装",
  };

  return (
    <section>
      <h3 className="text-base font-semibold text-ink">TimeWeave</h3>
      <p className="mt-1 mb-5 text-sm text-ink-muted">当前版本 {version}</p>
      <div className="flex items-center justify-between gap-4 border-y border-line py-4">
        <div>
          <h3 className="text-sm font-medium text-ink">自动检查更新</h3>
          <p className="mt-1 text-xs leading-5 text-ink-muted">启动时及之后每 6 小时检查一次。发现新版本时提醒你，确认后才下载。</p>
        </div>
        <Switch ariaLabel="自动检查更新" checked={updates.automatic} onCheckedChange={updates.toggle} />
      </div>
      <div className="flex items-center justify-between gap-4 py-5">
        <div className="flex-1" role="status">
          <p className="text-sm font-medium text-ink">{messages[phase]}</p>
          {phase === "downloading" && <progress aria-label="下载进度" className="mt-2 h-2 w-full accent-accent" value={progress} max={100} />}
          {error && <p className="mt-2 text-xs text-danger">{error}</p>}
          {ready && blocked && <p className="mt-2 text-xs text-ink-muted">请先保存设置并等待数据操作完成。</p>}
        </div>
        {ready ? (
          <Button disabled={blocked} onClick={() => setConfirm(true)}>重启完成更新</Button>
        ) : phase === "available" ? (
          <Button onClick={updates.download}>{error ? "重新下载" : "下载更新"}</Button>
        ) : (phase !== "installing" && phase !== "downloading") && (
          <Button variant="secondary" disabled={phase === "checking"} onClick={() => void updates.checkNow()}>检查更新</Button>
        )}
      </div>
      <ConfirmDialog open={confirm && !blocked} onOpenChange={setConfirm}
        title="现在重启 TimeWeave？" description="请先保存正在编辑的内容。取消后可以继续使用，稍后再回来重启。"
        confirmLabel="立即重启" onConfirm={updates.restart} />
    </section>
  );
}
