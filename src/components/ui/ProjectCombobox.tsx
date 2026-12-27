import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ChevronDown, FolderOpen, Plus, X } from "lucide-react";
import type { Project } from "../../types";
import { cn } from "../../lib/cn";
import { Popover, PopoverContent, PopoverTrigger } from "./Popover";
import { Input } from "./Input";
import { ProjectDot } from "./ProjectDot";
import { Button } from "./Button";

function normalize(value: string) {
  return value.trim().split(/\s+/).join(" ");
}

export function ProjectCombobox({
  value,
  pendingName,
  onChange,
  projects,
  ariaLabel = "项目",
  disabled = false,
  compact = false,
  allowCreate = true,
  className,
}: {
  value: string | null;
  pendingName?: string;
  onChange: (projectId: string | null, projectName?: string) => void;
  projects: Project[];
  ariaLabel?: string;
  disabled?: boolean;
  compact?: boolean;
  allowCreate?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const selected = projects.find((project) => project.id === value) ?? null;
  const displayedName = selected?.name ?? (value ? undefined : pendingName) ?? null;

  const sorted = useMemo(
    () => projects.slice().sort((a, b) => a.name.localeCompare(b.name, "zh-Hans-CN")),
    [projects],
  );
  const normalizedQuery = normalize(query);
  const lowerQuery = normalizedQuery.toLocaleLowerCase();
  const matches = normalizedQuery
    ? sorted.filter((project) => project.name.toLocaleLowerCase().includes(lowerQuery))
    : sorted;
  const exact = normalizedQuery
    ? sorted.find((project) => project.name.toLocaleLowerCase() === lowerQuery)
    : undefined;
  const tooLong = [...normalizedQuery].length > 40;
  const canCreate = allowCreate && normalizedQuery.length > 0 && !exact && !tooLong;
  const options = [
    ...matches.map((project) => ({
      key: project.id,
      label: project.name,
      projectId: project.id as string | null,
    })),
    ...(canCreate
      ? [{ key: "__create__", label: `新建项目“${normalizedQuery}”`, projectId: null }]
      : []),
  ];

  const defaultIndex = exact ? matches.indexOf(exact) : canCreate ? matches.length : 0;
  const active = highlight !== null && options[highlight] ? highlight : defaultIndex;

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setHighlight(null);
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [open]);

  useEffect(() => {
    if (open) document.getElementById(listId + "-" + active)?.scrollIntoView({block:"nearest"});
  }, [active, open, listId]);

  function select(option: (typeof options)[number] | undefined) {
    if (!option) return;
    if (option.key === "__create__") onChange(null, normalizedQuery);
    else onChange(option.projectId, undefined);
    setOpen(false);
  }

  function keyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setHighlight(Math.min(active + 1, options.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setHighlight(Math.max(active - 1, 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      select(options[active]);
    } else if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
    }
  }

  return (
    <div className={cn("flex min-w-0 items-center gap-1", className)}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            data-project-combobox-trigger
            disabled={disabled}
            aria-label={`${ariaLabel}：${displayedName ?? "未归类"}`}
            className={cn(
              "flex min-w-0 flex-1 items-center gap-2 rounded-lg text-left text-sm text-ink outline-none transition-colors hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-accent/40 disabled:cursor-not-allowed disabled:opacity-50",
              compact ? "h-8 px-2 text-xs" : "h-9 px-2",
              !selected && "text-ink-muted",
            )}
          >
            {selected ? <ProjectDot id={selected.id} /> : <FolderOpen className="h-4 w-4 shrink-0 text-ink-faint" aria-hidden="true" />}
            <span className={cn("min-w-0 flex-1 truncate", !displayedName && "text-ink-muted")} title={displayedName ?? undefined}>
              {displayedName ?? "未归类"}
            </span>
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-ink-faint" aria-hidden="true" />
          </button>
        </PopoverTrigger>
        <PopoverContent data-project-combobox align="start" side="bottom" className="w-72 p-2" onOpenAutoFocus={(event) => event.preventDefault()}>
          <div className="p-1 pb-2">
            <Input
              ref={inputRef}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setHighlight(null);
              }}
              onKeyDown={keyDown}
              placeholder="搜索或输入新项目"
              aria-label={`搜索${ariaLabel}`}
              aria-controls={listId}
              aria-activedescendant={options[active] ? listId + "-" + active : undefined}
              aria-autocomplete="list"
              className="h-9 text-sm"
            />
          </div>
          <div id={listId} role="listbox" aria-label={ariaLabel} className="max-h-64 overflow-y-auto">
            <button
              type="button"
              role="option"
              aria-selected={!selected}
              onClick={() => {
                onChange(null);
                setOpen(false);
              }}
              className="flex h-9 w-full items-center gap-2 rounded-lg px-2 text-left text-sm text-ink-muted outline-none hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-accent/40"
            >
              <span className="h-2 w-2 rounded-full border border-line-strong" aria-hidden="true" />
              未归类
            </button>
            {options.map((option, index) => (
              <button
                key={option.key}
                id={listId + "-" + index}
                type="button"
                role="option"
                aria-selected={option.projectId === value && option.key !== "__create__"}
                onPointerMove={() => setHighlight(index)}
                onClick={() => select(option)}
                className={cn(
                  "flex h-9 w-full items-center gap-2 rounded-lg px-2 text-left text-sm outline-none",
                  index === active ? "bg-break-block text-break-block-ink" : "text-ink",
                  option.key === "__create__" && "text-break-block-ink",
                )}
              >
                {option.key === "__create__" ? (
                  <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
                ) : (
                  <ProjectDot id={option.key} />
                )}
                <span className="min-w-0 flex-1 truncate" title={option.label}>
                  {option.label}
                </span>
              </button>
            ))}
            {options.length === 0 && (
              <p className="px-2 py-3 text-xs text-ink-muted">
                {tooLong ? "项目名称不能超过 40 个字符。" : normalizedQuery ? "没有匹配的项目" : "还没有项目，输入名称即可新建。"}
              </p>
            )}
            {tooLong && options.length > 0 && (
              <p className="px-2 py-2 text-xs text-danger">项目名称不能超过 40 个字符。</p>
            )}
          </div>
        </PopoverContent>
      </Popover>
      {(selected || displayedName) && !disabled && (
        <Button
          type="button"
          variant="ghost"
          size="iconSm"
          className="h-7 w-7 shrink-0 text-ink-faint"
          aria-label="清除项目"
          title="清除项目"
          onClick={() => onChange(null)}
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </Button>
      )}
    </div>
  );
}
