import { useCallback, useEffect, useRef, useState } from "react";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { isTauri } from "@tauri-apps/api/core";
import { toast } from "sonner";

const preference = "timeweave.autoCheckUpdates";
const notice = "timeweave-update";
type Phase = "idle" | "checking" | "current" | "available" | "downloading" | "ready" | "installing" | "installed";

export function useAppUpdates(openUpdates: () => void) {
  const preview = import.meta.env.DEV && isTauri();
  const [automatic, setAutomatic] = useState(() => localStorage.getItem(preference) !== "false");
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState("");
  const [progress, setProgress] = useState<number>();
  const update = useRef<Update | null>(null);
  const busy = useRef(false);
  const open = useRef(openUpdates);
  open.current = openUpdates;

  function toggle(value: boolean) {
    try {
      localStorage.setItem(preference, String(value));
      setAutomatic(value);
      if (!value) toast.dismiss(notice);
    } catch {
      toast.error("未能保存自动检查偏好，请重试");
    }
  }

  const checkNow = useCallback(async (background = false) => {
    if (busy.current || update.current) return;
    busy.current = true;
    setError("");
    setPhase("checking");
    try {
      const result = await check({ timeout: 15000 });
      update.current = result;
      setPhase(result ? "available" : "current");
      if (result && background && localStorage.getItem(preference) !== "false") {
        toast("发现 TimeWeave " + result.version, {
          id: notice, duration: Infinity,
          description: "可在「设置 → 软件更新」中下载。",
          action: { label: "查看更新", onClick: () => open.current() },
        });
      }
    } catch {
      setPhase("idle");
      setError("暂时无法获取更新，请检查网络或稍后重试。");
    } finally {
      busy.current = false;
    }
  }, []);

  useEffect(() => {
    if (preview || !automatic) return;
    const start = window.setTimeout(() => void checkNow(true), 3000);
    const interval = window.setInterval(() => void checkNow(true), 6 * 3600_000);
    return () => {
      clearTimeout(start);
      clearInterval(interval);
    };
  }, [automatic, checkNow, preview]);

  async function download() {
    const item = update.current;
    if (!item || busy.current || phase !== "available") return;
    busy.current = true;
    toast.dismiss(notice);
    setPhase("downloading");
    setProgress(undefined);
    setError("");
    let received = 0;
    let total: number | undefined;
    try {
      await item.download(event => {
        if (event.event === "Started") total = event.data.contentLength;
        if (event.event === "Progress" && total) {
          received += event.data.chunkLength;
          setProgress(Math.min(99, Math.floor(received * 100 / total)));
        }
      }, { timeout: 600000 });
      setPhase("ready");
      toast.success("更新已就绪", { description: "在「软件更新」中确认重启即可完成安装。" });
    } catch {
      setPhase("available");
      setError("下载或签名验证失败，未安装更新。请稍后重试。");
    } finally {
      busy.current = false;
    }
  }

  async function restart() {
    const item = update.current;
    if (!item || busy.current || (phase !== "ready" && phase !== "installed")) return;
    busy.current = true;
    setPhase("installing");
    setError("");
    let installed = phase === "installed";
    try {
      if (!installed) await item.install();
      installed = true;
      await relaunch();
    } catch {
      setPhase(installed ? "installed" : "available");
      setError(installed ? "更新已安装，请手动退出并重新打开 TimeWeave。" :
        "安装失败。请确认应用位于可写的「应用程序」目录，然后重新下载。");
    } finally {
      busy.current = false;
    }
  }

  return { preview, automatic, toggle, phase, version: update.current?.version, progress, error, checkNow, download, restart };
}

export type AppUpdates = ReturnType<typeof useAppUpdates>;
