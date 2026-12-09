import { useEffect, useState, type RefObject } from "react";

/** True while the element can still scroll down; drives the fade at the bottom of the route list. */
export function useScrollMore(ref: RefObject<HTMLElement | null>): boolean {
  const [more, setMore] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setMore(el.scrollTop + el.clientHeight < el.scrollHeight - 1);
    update();
    el.addEventListener("scroll", update, { passive: true });
    // the list grows or the window resizes without a scroll event
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    if (resize) {
      resize.observe(el);
      for (const child of el.children) resize.observe(child);
    }
    return () => {
      el.removeEventListener("scroll", update);
      resize?.disconnect();
    };
  }, [ref]);

  return more;
}
