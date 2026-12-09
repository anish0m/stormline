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

export const DENVER = { label: "Denver, CO, USA", lat: 39.7392, lon: -104.9903 };
export const CHEYENNE = { label: "Cheyenne, WY, USA", lat: 41.14, lon: -104.8202 };
