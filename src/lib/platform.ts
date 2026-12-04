export function isNativeMac(): boolean {
  if (typeof window === "undefined" || typeof navigator === "undefined") return false;
  if ((window as any).__TIMEWEAVE_MOCK__) return false;
  return /Mac/.test(navigator.platform);
}

/**
 * The macOS traffic lights sit in the top-left corner of the window, so every
 * view that draws its own header has to leave that space free. The flag is
 * published on the document root and the padding is owned by one CSS rule.
 */
export function applyNativeChromeFlag(): void {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.nativeChrome = isNativeMac() ? "true" : "false";
}
