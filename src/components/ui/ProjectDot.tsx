const colours = ["bg-break", "bg-accent", "bg-warning", "bg-meeting-block-line", "bg-danger"];

/** Visual hint only. The stable project ID keeps the colour across renames. */
export function ProjectDot({ id }: { id: string }) {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return <span aria-hidden="true" className={`size-1.5 shrink-0 rounded-full ${colours[hash % colours.length]}`} />;
}
