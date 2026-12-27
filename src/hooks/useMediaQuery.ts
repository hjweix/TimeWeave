import { useEffect, useState } from "react";

/**
 * Tracks a CSS media query from React.
 *
 * The workspace layout needs to know the window width to decide whether the
 * right rail holds one panel or two. The Agent panel and the task detail
 * share that rail, so the decision has to live in state rather than in a
 * stylesheet alone.
 */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
    return window.matchMedia(query).matches;
  });

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const list = window.matchMedia(query);
    const update = () => setMatches(list.matches);
    update();
    list.addEventListener("change", update);
    return () => list.removeEventListener("change", update);
  }, [query]);

  return matches;
}
