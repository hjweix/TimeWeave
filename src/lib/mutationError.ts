import { toast } from "sonner";
import { formatErrorMessage } from "./errorMessage";

/**
 * Central failure feedback for write operations.
 *
 * Every mutation that changes local data routes its errors through here so a
 * failed write is always visible. Callers that already surface their own
 * error (inline forms, dialogs) can pass `silent` and handle it themselves.
 */
export function reportMutationError(
  error: unknown,
  title: string,
  fallback = "请重试",
): void {
  toast.error(title, { description: formatErrorMessage(error, fallback) });
}

/**
 * Build an `onError` handler for a React Query mutation.
 *
 * React Query v5 calls the hook-level `onError` for both `mutate` and
 * `mutateAsync`. Callers that already catch the rejection themselves would
 * otherwise report the same failure twice, so they can opt out by passing
 * `handled: true` at the call site (see `mutateOptions`).
 */
export function mutationErrorHandler(title: string, fallback = "请重试") {
  return (error: unknown) => {
    reportMutationError(error, title, fallback);
  };
}
