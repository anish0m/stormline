import { vi } from "vitest";

/** Stub fetch with a queue of [status, body] answers; returns the mock to inspect calls. */
export function stubFetch(...answers: [number, unknown][]) {
  const mock = vi.fn(async () => {
    const [status, body] = answers.shift() ?? [500, {}];
    return new Response(JSON.stringify(body), { status });
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const isSearch = (url: unknown) => String(url).includes("/geocode?");

/**
 * Like stubFetch for whole-app tests: place searches are answered from DENVER and CHEYENNE
 * and do not use up the queue, which is left for the plan and heatmap calls.
 */
export function stubApi(...answers: [number, unknown][]) {
  const mock = vi.fn(async (url: string) => {
    if (isSearch(url)) {
      const query = new URL(url, "http://x").searchParams.get("q")?.toLowerCase() ?? "";
      return json(200, { results: PLACES.filter((p) => p.label.toLowerCase().startsWith(query)) });
    }
    const [status, body] = answers.shift() ?? [500, {}];
    return json(status, body);
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}

/** The calls of a stubApi mock other than place searches. */
export const apiCalls = (mock: ReturnType<typeof stubApi>) =>
  mock.mock.calls.filter(([url]) => !isSearch(url));

export const DENVER = { label: "Denver, CO, USA", lat: 39.7392, lon: -104.9903 };
export const CHEYENNE = { label: "Cheyenne, WY, USA", lat: 41.14, lon: -104.8202 };
const PLACES = [DENVER, CHEYENNE];
