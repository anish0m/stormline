import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubFetch } from "../../test/api";
import { POLL_LIMIT_MS, POLL_MS, TIMEOUT_MESSAGE, useHeatmap } from "./useHeatmap";

/** 1 cell x 1 hour, everything LOW */
const READY = {
  status: "ready",
  grid: { spacing_deg: 0.5, cells: [[39.5, -105]] },
  hours: 1,
  start: "2026-12-09T14:00:00Z",
  risk: btoa("\x00"),
  wind: btoa("\x00\x00"),
  rain: btoa("\x00\x00"),
  snow: btoa("\x00\x00"),
};
const PENDING = { status: "pending" };

/** let the pending fetch promises settle, then move the clock */
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("useHeatmap", () => {
  it("polls every second until the heatmap is ready, then stops", async () => {
    const fetchMock = stubFetch([202, PENDING], [202, PENDING], [200, READY]);
    const { result } = renderHook(() => useHeatmap("hm_1"));
    expect(result.current.status).toBe("loading");
    await advance(2 * POLL_MS);
    expect(result.current.status).toBe("ready");
    if (result.current.status === "ready") expect(result.current.heatmap.cells).toHaveLength(1);
    await advance(5 * POLL_MS);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("shows the API's message when the heatmap fails", async () => {
    stubFetch([404, { code: "not_found", message: "Heatmap not found or expired" }]);
    const { result } = renderHook(() => useHeatmap("hm_1"));
    await advance(0);
    expect(result.current).toEqual({ status: "error", message: "Heatmap not found or expired" });
  });

  it("gives up after 30 seconds of pending", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(PENDING), { status: 202 }));
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useHeatmap("hm_1"));
    await advance(POLL_LIMIT_MS);
    expect(result.current).toEqual({ status: "error", message: TIMEOUT_MESSAGE });
    const calls = fetchMock.mock.calls.length;
    expect(calls).toBeLessThanOrEqual(POLL_LIMIT_MS / POLL_MS + 1);
    await advance(5 * POLL_MS);
    expect(fetchMock).toHaveBeenCalledTimes(calls);
  });

  it("stops polling when the page closes", async () => {
    const fetchMock = stubFetch([202, PENDING], [202, PENDING], [202, PENDING]);
    const { unmount } = renderHook(() => useHeatmap("hm_1"));
    await advance(0);
    unmount();
    await advance(5 * POLL_MS);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
