import { LoaderCircle } from "lucide-react";
import { Button } from "./Button";

export function QueryErrorState({
  message,
  isRetrying,
  onRetry,
}: {
  message: string;
  isRetrying: boolean;
  onRetry: () => unknown;
}) {
  return (
    <div className="flex min-h-40 flex-col items-center justify-center gap-3 px-6 py-8 text-center">
      <p role="alert" className="text-sm text-danger">{message}</p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={isRetrying}
        aria-busy={isRetrying}
        onClick={() => void onRetry()}
      >
        {isRetrying ? <LoaderCircle className="h-3.5 w-3.5 motion-safe:animate-spin" aria-hidden="true" /> : null}
        {isRetrying ? "正在重试…" : "重试加载"}
      </Button>
    </div>
  );
}
