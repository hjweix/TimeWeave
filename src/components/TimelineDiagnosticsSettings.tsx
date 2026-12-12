import { useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import { Button } from "./ui/Button";
import { Switch } from "./ui/Switch";
import { toast } from "sonner";
import {
  setTimelineDiagnosticsEnabled,
  timelineDiagnosticsEnabled,
  timelineDiagnosticsMarkdown,
} from "../lib/timelineDiagnostics";

export function TimelineDiagnosticsSettings() {
  const [enabled, setEnabled] = useState(timelineDiagnosticsEnabled);
  const [exporting, setExporting] = useState(false);

  function changeEnabled(next: boolean) {
    try {
      setTimelineDiagnosticsEnabled(next);
      setEnabled(next);
    } catch {
      toast.error("无法保存诊断日志设置");
    }
  }

  async function exportLog() {
    setExporting(true);
    try {
      const content = timelineDiagnosticsMarkdown();
      if (!content) {
        toast.info("暂无诊断日志，请先开启记录并在时间轴上操作。");
        return;
      }
      const filename = `timeweave-timeline-diagnostics-${new Date().toISOString().replace(/[:.]/g, "-")}.md`;
      if (isTauri()) {
        const path = await save({
          title: "导出时间轴诊断日志",
          defaultPath: filename,
          filters: [{ name: "Markdown", extensions: ["md"] }],
        });
        if (!path) return;
        await invoke("save_markdown_file", { path, content });
      } else {
        const url = URL.createObjectURL(new Blob([content], { type: "text/markdown;charset=utf-8" }));
        const link = document.createElement("a");
        link.href = url;
        link.download = filename;
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      toast.success("诊断日志已导出");
    } catch {
      toast.error("诊断日志导出失败，请重试。");
    } finally {
      setExporting(false);
    }
  }

  return (
    <section aria-labelledby="timeline-diagnostics-title">
      <h3 id="timeline-diagnostics-title" className="mb-3 text-sm font-semibold text-ink">时间轴诊断</h3>
      <div className="flex items-center justify-between gap-3 border-t border-line py-3">
        <div>
          <p className="text-sm">记录时间轴交互</p>
          <p className="mt-1 text-xs text-ink-faint">保留最近 300 条鼠标和保存事件，可在重启后导出。日志不包含任务内容。</p>
        </div>
        <Switch checked={enabled} onCheckedChange={changeEnabled} ariaLabel="记录时间轴交互" />
      </div>
      <Button variant="outline" size="sm" onClick={() => void exportLog()} disabled={exporting}>
        导出诊断日志
      </Button>
    </section>
  );
}
