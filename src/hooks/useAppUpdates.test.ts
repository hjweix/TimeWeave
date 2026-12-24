import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { useAppUpdates } from "./useAppUpdates";

vi.mock("@tauri-apps/plugin-updater", () => ({ check: vi.fn() }));
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch: vi.fn() }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), dismiss: vi.fn() }) }));

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
  vi.resetAllMocks();
});

test("automatic checks respect the persisted preference and do not overlap", async () => {
  vi.useFakeTimers();
  const first = renderHook(() => useAppUpdates(vi.fn()));
  act(() => first.result.current.toggle(false));
  first.unmount();
  const { result } = renderHook(() => useAppUpdates(vi.fn()));
  await act(() => vi.advanceTimersByTimeAsync(6 * 3600_000));
  expect(check).not.toHaveBeenCalled();
  vi.mocked(check).mockResolvedValue(null);
  await act(() => result.current.checkNow());
  expect(result.current.phase).toBe("current");
  act(() => result.current.toggle(true));
  vi.mocked(check).mockReturnValue(new Promise(() => {}));
  await act(() => vi.advanceTimersByTimeAsync(7 * 3600_000));
  expect(check).toHaveBeenCalledTimes(2);
});

test("only a successful download can install and a failed restart never reinstalls", async () => {
  const download = vi.fn().mockRejectedValueOnce(new Error("invalid signature")).mockResolvedValue(undefined);
  const install = vi.fn();
  vi.mocked(check).mockResolvedValue({ version: "1.2.3", download, install } as unknown as Update);
  const { result } = renderHook(() => useAppUpdates(vi.fn()));
  await act(() => result.current.checkNow());
  expect(download).not.toHaveBeenCalled();
  await act(() => result.current.download());
  await act(() => result.current.restart());
  expect(install).not.toHaveBeenCalled();
  await act(() => result.current.download());
  expect(result.current.phase).toBe("ready");
  expect(install).not.toHaveBeenCalled();
  vi.mocked(relaunch).mockRejectedValueOnce(new Error("failed"));
  await act(() => result.current.restart());
  expect(result.current.phase).toBe("installed");
  await act(() => result.current.restart());
  expect(install).toHaveBeenCalledTimes(1);
  expect(relaunch).toHaveBeenCalledTimes(2);
});
