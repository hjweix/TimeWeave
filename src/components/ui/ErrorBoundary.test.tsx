import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { ErrorBoundary } from "./ErrorBoundary";

afterEach(() => {
  cleanup();
});

function Boom({ shouldThrow }: { shouldThrow: boolean }) {
  if (shouldThrow) throw new Error("渲染失败");
  return <p>正常内容</p>;
}

describe("ErrorBoundary", () => {
  it("renders children when nothing fails", () => {
    render(
      <ErrorBoundary>
        <Boom shouldThrow={false} />
      </ErrorBoundary>,
    );
    expect(screen.getByText("正常内容")).toBeTruthy();
  });

  it("catches a render error and shows a readable Chinese message instead of a blank screen", () => {
    const onError = vi.fn();
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    render(
      <ErrorBoundary label="时间轴" onError={onError}>
        <Boom shouldThrow />
      </ErrorBoundary>,
    );

    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByText("时间轴出现异常")).toBeTruthy();
    expect(screen.getByText(/你的数据已经安全保存在本机/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "重试这一部分" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "重新载入应用" })).toBeTruthy();
    expect(onError).toHaveBeenCalledTimes(1);

    consoleError.mockRestore();
  });

  it("keeps the original error and component stack in the console", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    render(
      <ErrorBoundary>
        <Boom shouldThrow />
      </ErrorBoundary>,
    );

    expect(consoleError).toHaveBeenCalled();
    const logged = consoleError.mock.calls[0]?.[1];
    expect(logged instanceof Error ? logged.message : String(logged)).toContain("渲染失败");

    consoleError.mockRestore();
  });

  it("uses a custom fallback when one is provided", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    render(
      <ErrorBoundary fallback={<p>自定义兜底</p>}>
        <Boom shouldThrow />
      </ErrorBoundary>,
    );

    expect(screen.getByText("自定义兜底")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();

    consoleError.mockRestore();
  });
});
