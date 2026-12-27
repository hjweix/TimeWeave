import { useRef, useState } from "react";
import { Dialog, DialogDescription, DialogTitle } from "./ui/Dialog";

export function CommandPalette({ close, commands }: {
  close: () => void;
  commands: { label: string; run: () => void }[];
}) {
  const [query, setQuery] = useState("");
  const trigger = useRef(document.activeElement);
  const ranCommand = useRef(false);
  const matches = commands.filter(({ label }) => label.toLowerCase().includes(query.trim().toLowerCase()));

  function select(run: () => void) {
    ranCommand.current = true;
    close();
    run();
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) close(); }} onCloseAutoFocus={(event) => {
      event.preventDefault();
      if (!ranCommand.current && trigger.current instanceof HTMLElement) trigger.current.focus();
    }} className="h-auto max-h-[calc(100dvh-72px)] w-[min(480px,calc(100vw-32px))]">
      <div className="border-b border-line px-5 py-4">
        <DialogTitle className="text-base font-semibold">命令面板</DialogTitle>
        <DialogDescription className="sr-only">搜索并运行常用操作</DialogDescription>
        <input autoFocus aria-label="搜索命令" placeholder="搜索命令" value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing || event.keyCode === 229 || !matches[0]) return;
            event.preventDefault();
            select(matches[0].run);
          }}
          className="mt-3 h-10 w-full rounded-lg border border-line bg-bg px-3 text-sm focus-visible:outline-2 focus-visible:outline-accent" />
      </div>
      <div className="min-h-0 overflow-y-auto p-2">
        {matches.length === 0 && <p role="status" className="px-3 py-4 text-sm text-ink-muted">没有匹配的命令</p>}
        {matches.map(({ label, run }) => (
          <button key={label} type="button" onClick={() => select(run)}
            className="block min-h-10 w-full rounded-lg px-3 text-left text-sm hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent">
            {label}
          </button>
        ))}
      </div>
    </Dialog>
  );
}
