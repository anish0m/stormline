import { afterEach, describe, expect, it, vi } from "vitest";
import { stubFetch } from "../test/api";
import { API_BASE_URL, ApiError, geocode, planTrip, request } from "./api";

afterEach(() => vi.unstubAllGlobals());

describe("request", () => {
  it("returns the JSON body on success", async () => {
    stubFetch([200, { ok: true }]);
    await expect(request("/health")).resolves.toEqual({ ok: true });
  });

  it("throws the API's code and message", async () => {
    stubFetch([422, { code: "no_route", message: "No truck route found" }]);
    const error = await request("/trips/plan").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 422, code: "no_route", message: "No truck route found" });
  });

  it("falls back to a generic message for a non-JSON error page", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("<h1>Not Found</h1>", { status: 404 })),
    );
    await expect(request("/x")).rejects.toMatchObject({
      code: "error",
      message: "Request failed (404)",
    });
  });

  it("reports a network failure as network_error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))),
    );
    await expect(request("/x")).rejects.toMatchObject({ status: 0, code: "network_error" });
  });

  it("rethrows an abort so callers can ignore it", async () => {
    const abort = new DOMException("Aborted", "AbortError");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Promise.reject(abort)),
    );
    await expect(request("/x")).rejects.toBe(abort);
  });
});

describe("endpoints", () => {
  it("geocode encodes the query and returns the results", async () => {
    const fetch = stubFetch([200, { results: [{ label: "A & B", lat: 1, lon: 2 }] }]);
    await expect(geocode("A & B")).resolves.toEqual([{ label: "A & B", lat: 1, lon: 2 }]);
    expect(fetch).toHaveBeenCalledWith(`${API_BASE_URL}/geocode?q=A%20%26%20B`, expect.anything());
  });

  it("planTrip posts the trip as JSON", async () => {
    const fetch = stubFetch([200, { plan_id: "pl_1" }]);
    const trip = {
      origin: { label: "", lat: 1, lon: 2 },
      destination: { label: "", lat: 3, lon: 4 },
      departure_at: "2026-12-09T10:00:00.000Z",
      load_lb: 1,
      interval_mi: 25 as const,
    };
    await planTrip(trip);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${API_BASE_URL}/trips/plan`);
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual(trip);
  });
});
