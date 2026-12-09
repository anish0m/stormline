import { useEffect, useState } from "react";
import { ApiError } from "../../lib/api";
import { decodeHeatmap, getHeatmap, type Heatmap } from "../../lib/heatmap";

/** SR-HM-5: ask every second, give up after 30 s. */
export const POLL_MS = 1000;
export const POLL_LIMIT_MS = 30_000;

export const TIMEOUT_MESSAGE =
  "The weather overlay is taking too long. Plan the trip again to retry.";
const FAILED_MESSAGE = "The weather overlay could not be loaded.";

export type HeatmapState =
  | { status: "loading" }
  | { status: "ready"; heatmap: Heatmap }
  | { status: "error"; message: string };

const LOADING: HeatmapState = { status: "loading" };

/** Poll the plan's heatmap until it is ready; decoded once, then no more requests (SR-HM-6). */
export function useHeatmap(id: string): HeatmapState {
  // keyed by id, so a new plan shows "loading" without resetting state inside the effect
  const [result, setResult] = useState<{ id: string; state: HeatmapState } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const deadline = Date.now() + POLL_LIMIT_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (state: HeatmapState) => setResult({ id, state });

    async function poll() {
      try {
        const body = await getHeatmap(id, controller.signal);
        if (controller.signal.aborted) return;
        if (body.status === "ready") finish({ status: "ready", heatmap: decodeHeatmap(body) });
        else if (Date.now() + POLL_MS > deadline)
          finish({ status: "error", message: TIMEOUT_MESSAGE });
        else timer = setTimeout(() => void poll(), POLL_MS);
      } catch (error) {
        if (controller.signal.aborted) return;
        const message = error instanceof ApiError ? error.message : FAILED_MESSAGE;
        finish({ status: "error", message });
      }
    }

    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [id]);

  return result?.id === id ? result.state : LOADING;
}
