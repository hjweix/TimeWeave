export function taskDescriptionPreview(markdown: string): string {
  return markdown
    .replace(/^[ \t]*(?:```|~~~)[\s\S]*?(?:^[ \t]*(?:```|~~~)[ \t]*$|$(?![\s\S]))/gm, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/^[ \t]*(?:#{1,6}[ \t]+|>[ \t]*)/gm, "")
    .replace(/^[ \t]*[-+*][ \t]+\[([ xX])\][ \t]+/gm, (_, checked: string) => checked === " " ? "☐ " : "☑ ")
    .replace(/^[ \t]*[-+*][ \t]+/gm, "• ")
    .replace(/^[ \t]*(\d+)[.)][ \t]+/gm, "$1. ")
    .replace(/[*_`~]/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, 300);
}
