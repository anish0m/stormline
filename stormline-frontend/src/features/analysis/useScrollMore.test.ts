import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useScrollMore } from "./useScrollMore";

/** A scroll box with fixed sizes (jsdom has no layout). */
function box(scrollHeight: number, clientHeight: number, scrollTop = 0) {
  const el = document.createElement("div");
  el.appendChild(document.createElement("ul"));
  Object.defineProperty(el, "scrollHeight", { configurable: true, value: scrollHeight });
  Object.defineProperty(el, "clientHeight", { configurable: true, value: clientHeight });
  el.scrollTop = scrollTop;
  return el;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useScrollMore", () => {
  it("is false without an element", () => {
    const { result } = renderHook(() => useScrollMore({ current: null }));
    expect(result.current).toBe(false);
  });

  it("is false when everything fits", () => {
    const { result } = renderHook(() => useScrollMore({ current: box(300, 300) }));
    expect(result.current).toBe(false);
  });

  it("is true while more is below and false at the bottom", () => {
    const el = box(900, 300);
    const { result } = renderHook(() => useScrollMore({ current: el }));
    expect(result.current).toBe(true);

    act(() => {
      el.scrollTop = 600;
      el.dispatchEvent(new Event("scroll"));
    });
    expect(result.current).toBe(false);
  });

  it("rechecks on resize and stops watching on unmount", () => {
    const observed: Element[] = [];
    let changed = () => {};
    const disconnect = vi.fn();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          changed = callback;
        }
        observe(target: Element) {
          observed.push(target);
        }
        disconnect = disconnect;
      },
    );
    const el = box(300, 300);
    const { result, unmount } = renderHook(() => useScrollMore({ current: el }));
    expect(observed).toEqual([el, el.firstElementChild]);
    expect(result.current).toBe(false);

    Object.defineProperty(el, "scrollHeight", { configurable: true, value: 700 });
    act(() => changed());
    expect(result.current).toBe(true);

    unmount();
    expect(disconnect).toHaveBeenCalled();
  });
});
