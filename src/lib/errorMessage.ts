const SECRET_PATTERNS = [
  /\bBearer\s+[^\s,;]+/gi,
  /\bsk-[A-Za-z0-9_-]{8,}/g,
];

function extractMessage(value: unknown, depth = 0): string | null {
  if (depth > 2) return null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (parsed !== null && typeof parsed === "object") {
        return extractMessage(parsed, depth + 1);
      }
    } catch {
      // Tauri may reject with a plain text message instead of a JSON payload.
    }
    return trimmed;
  }
  if (value instanceof Error) return extractMessage(value.message, depth + 1);
  if (value !== null && typeof value === "object" && "message" in value) {
    return extractMessage(value.message, depth + 1);
  }
  return null;
}

export function formatErrorMessage(error: unknown, fallback: string): string {
  const message = extractMessage(error);
  if (!message) return fallback;
  const safeMessage = SECRET_PATTERNS.reduce(
    (result, pattern) => result.replace(pattern, "[凭据已隐藏]"),
    message,
  );
  if (/Agent request failed:|HttpError:/i.test(safeMessage)) {
    const status = safeMessage.match(/(?:HTTP|status code)\s*[:=]?\s*(\d{3})\b/i)?.[1];
    if (status) {
      const code = Number(status);
      if (code === 401 || code === 403) {
        return `模型服务认证失败（HTTP ${code}）。请检查服务商与 API Key。`;
      }
      if (code === 404) {
        return "模型服务未找到请求地址（HTTP 404）。请检查 Base URL 和模型名称。";
      }
      if (code === 429) {
        return "模型服务请求过于频繁（HTTP 429）。请稍后重试或检查服务额度。";
      }
      if (code >= 500) {
        return `模型服务暂时不可用（HTTP ${code}）。请检查服务地址与服务状态后重试。`;
      }
      return `模型服务拒绝了请求（HTTP ${code}）。请检查模型名称和连接配置。`;
    }
    return fallback;
  }
  return safeMessage.slice(0, 240);
}
