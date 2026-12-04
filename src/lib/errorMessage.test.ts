import { describe, expect, it } from "vitest";
import { formatErrorMessage } from "./errorMessage";

describe("formatErrorMessage", () => {
  it("extracts the backend message from Tauri's serialized error payload", () => {
    expect(
      formatErrorMessage(
        '{"kind":"validation","message":"Claude Code 未返回最终结果"}',
        "连接失败，请检查配置",
      ),
    ).toBe("Claude Code 未返回最终结果");
  });

  it("supports Error instances and structured error objects", () => {
    expect(formatErrorMessage(new Error("MCP 子进程启动失败"), "失败")).toBe("MCP 子进程启动失败");
    expect(formatErrorMessage({ kind: "validation", message: "模型未调用查询工具" }, "失败")).toBe("模型未调用查询工具");
  });

  it("redacts credential-shaped strings and bounds long error messages", () => {
    expect(formatErrorMessage("Authorization: Bearer abcdefghijklmnop sk-1234567890", "失败"))
      .toBe("Authorization: [凭据已隐藏] [凭据已隐藏]");
    expect(formatErrorMessage("x".repeat(300), "失败")).toHaveLength(240);
  });

  it.each([
    [401, "模型服务认证失败（HTTP 401）。请检查服务商与 API Key。"],
    [404, "模型服务未找到请求地址（HTTP 404）。请检查 Base URL 和模型名称。"],
    [429, "模型服务请求过于频繁（HTTP 429）。请稍后重试或检查服务额度。"],
    [502, "模型服务暂时不可用（HTTP 502）。请检查服务地址与服务状态后重试。"],
  ])("turns HTTP %i into a useful Agent connection hint", (status, expected) => {
    expect(formatErrorMessage(
      new Error(`Agent request failed: HttpError: Invalid status code ${status} Bad Gateway with message:`),
      "连接失败，请检查配置",
    )).toBe(expected);
  });

  it("uses the fallback when an error has no message", () => {
    expect(formatErrorMessage({ kind: "validation" }, "连接失败，请检查配置")).toBe("连接失败，请检查配置");
  });
});
