import { useEffect, useRef } from "react";
import { CrepeBuilder } from "@milkdown/crepe/builder";
import { blockEdit } from "@milkdown/crepe/feature/block-edit";
import { codeMirror } from "@milkdown/crepe/feature/code-mirror";
import { cursor } from "@milkdown/crepe/feature/cursor";
import { linkTooltip } from "@milkdown/crepe/feature/link-tooltip";
import { listItem } from "@milkdown/crepe/feature/list-item";
import { placeholder as placeholderFeature } from "@milkdown/crepe/feature/placeholder";
import "@milkdown/crepe/theme/common/style.css";
import "@milkdown/crepe/theme/nord.css";
import { getMarkdown } from "@milkdown/kit/utils";
import { Milkdown, MilkdownProvider, useEditor } from "@milkdown/react";
import { cn } from "../../lib/cn";

function EditorInstance({ initialValue, onChange, onRegisterMarkdownReader, placeholder }: {
  initialValue: string;
  onChange: (value: string) => void;
  onRegisterMarkdownReader?: (reader: (() => string) | null) => void;
  placeholder: string;
}) {
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  // Milkdown normalizes the markdown it loads: `- [ ]` becomes `* [ ]`, a
  // trailing newline is appended, and so on. That normalization arrives as
  // the first `markdownUpdated` event and is indistinguishable from a user
  // edit, so callers would autosave a rewrite of the stored text just
  // because the panel was opened. The editor therefore only reports a
  // change after the user actually produced input.
  const userEditedRef = useRef(false);
  const editor = useEditor((root) => {
    // `beforeinput` covers typing, paste, drop and IME input. The `input`
    // event is kept as a fallback for browsers that only emit it. The
    // listener is attached to the editor root, so it also sees events from
    // the nested ProseMirror surface.
    const markEdited = () => {
      userEditedRef.current = true;
    };
    root.addEventListener("beforeinput", markEdited, true);
    root.addEventListener("input", markEdited, true);
    root.addEventListener("paste", markEdited, true);
    root.addEventListener("drop", markEdited, true);
    return new CrepeBuilder({
      root,
      defaultValue: initialValue,
    })
    .addFeature(blockEdit)
    .addFeature(codeMirror)
    .addFeature(cursor)
    .addFeature(linkTooltip)
    .addFeature(listItem)
    .addFeature(placeholderFeature, { text: placeholder, mode: "doc" })
    .on((listener) => listener.markdownUpdated((_ctx, markdown) => {
      if (!userEditedRef.current) return;
      onChangeRef.current(markdown);
    }));
  }, [placeholder]);

  useEffect(() => {
    if (editor.loading || !onRegisterMarkdownReader) return;
    const instance = editor.get();
    if (!instance) return;
    onRegisterMarkdownReader(() => {
      // Until the user edits, the editor still holds the untouched source
      // text. Reporting the normalized serialization here would make callers
      // see a phantom change and persist it.
      if (!userEditedRef.current) return initialValue;
      return instance.action(getMarkdown());
    });
    return () => onRegisterMarkdownReader(null);
  }, [editor.loading, onRegisterMarkdownReader, initialValue]);

  return <Milkdown />;
}

export function MarkdownEditor(props: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  resetKey: string;
  compact?: boolean;
  className?: string;
  onRegisterMarkdownReader?: (reader: (() => string) | null) => void;
}) {
  const { value, onChange, placeholder = "用 Markdown 记录目标、清单和上下文…", resetKey, compact = false, className, onRegisterMarkdownReader } = props;
  return (
    <div className={cn(
      "milkdown-editor-shell overflow-y-auto rounded-xl bg-bg shadow-[0_0_0_1px_rgba(34,35,32,0.08)]",
      compact ? "min-h-[180px] max-h-[240px]" : "min-h-[460px]",
      className,
    )} data-compact={compact ? "true" : "false"}>
      <MilkdownProvider key={resetKey}>
        <EditorInstance initialValue={value} onChange={onChange} onRegisterMarkdownReader={onRegisterMarkdownReader} placeholder={placeholder} />
      </MilkdownProvider>
    </div>
  );
}
