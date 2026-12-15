import { flushSync } from "react-dom";

export const isCalm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Makes a change to the page while one drawing moves and grows into another. `to` is read after the change.
 * A browser that cannot do this, or a reader who wants no motion, gets the change at once.
 */
export function moveDrawing(from: Element | null, change: () => void, to: () => Element | null) {
  if (!from || !document.startViewTransition || isCalm()) return change();
  const name = (drawing: Element | null, value: string) => (drawing as SVGElement | null)?.style.setProperty("view-transition-name", value);
  name(from, "drawing");
  const transition = document.startViewTransition(() => {
    name(from, "");
    flushSync(change);
    name(to(), "drawing");
  });
  // Skipped when the window is hidden or another one starts. The page has changed all the same.
  transition.ready.catch(() => {});
  void transition.finished.finally(() => name(to(), ""));
}
