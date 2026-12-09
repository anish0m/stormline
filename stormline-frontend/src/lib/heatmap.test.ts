import { afterEach, describe, expect, it, vi } from "vitest";
import { stubFetch } from "../test/api";
import { decodeHeatmap, getHeatmap, NO_DATA, variableLevel, type HeatmapPayload } from "./heatmap";

const b64 = (bytes: number[]) => btoa(String.fromCharCode(...bytes));
const u16 = (values: number[]) => b64(values.flatMap((v) => [v & 0xff, v >> 8]));

/** 2 cells x 2 hours, row-major by hour: [h0c0, h0c1, h1c0, h1c1] */
const PAYLOAD: HeatmapPayload = {
  status: "ready",
  grid: {
    spacing_deg: 0.5,
    cells: [
      [39.5, -105],
      [39.5, -104.5],
    ],
  },
  hours: 2,
  start: "2026-12-09T14:00:00Z",
  risk: b64([0, 4, 255, 2]),
  wind: u16([249, 550, 65535, 350]),
  rain: u16([0, 1000, 1001, 250]),
  snow: u16([49, 300, 301, 100]),
};

afterEach(() => vi.unstubAllGlobals());

describe("variableLevel", () => {
  it.each([
    [249, 0],
    [250, 1],
    [349, 1],
    [350, 2],
    [449, 2],
    [450, 3],
    [549, 3],
    [550, 4],
  ])("wind %i (mph x 10) is level %i", (raw, level) => {
    expect(variableLevel("wind", raw)).toBe(level);
  });

  it.each([
    [99, 0],
    [100, 1],
    [250, 2],
    [500, 3],
    [1000, 3],
    [1001, 4],
  ])("rain %i (in/hr x 1000) is level %i", (raw, level) => {
    expect(variableLevel("rain", raw)).toBe(level);
  });

  it.each([
    [49, 0],
    [50, 1],
    [100, 2],
    [200, 3],
    [300, 3],
    [301, 4],
  ])("snow %i (in/hr x 100) is level %i", (raw, level) => {
    expect(variableLevel("snow", raw)).toBe(level);
  });

  it("marks the missing value as no data", () => {
    expect(variableLevel("wind", 65535)).toBe(NO_DATA);
  });
});

describe("decodeHeatmap", () => {
  it("decodes every layer to levels in hour-major order", () => {
    const heatmap = decodeHeatmap(PAYLOAD);
    expect(heatmap.spacing).toBe(0.5);
    expect(heatmap.hours).toBe(2);
    expect([...heatmap.levels.risk]).toEqual([0, 4, NO_DATA, 2]);
    expect([...heatmap.levels.wind]).toEqual([0, 4, NO_DATA, 2]);
    expect([...heatmap.levels.rain]).toEqual([0, 3, 4, 2]);
    expect([...heatmap.levels.snow]).toEqual([0, 3, 4, 2]);
  });

  it("rejects a layer that does not cover every cell and hour", () => {
    expect(() => decodeHeatmap({ ...PAYLOAD, snow: u16([0, 0, 0]) })).toThrow(/snow/);
  });
});

describe("getHeatmap", () => {
  it("returns the pending marker from a 202", async () => {
    const fetchMock = stubFetch([202, { status: "pending" }]);
    await expect(getHeatmap("hm_1")).resolves.toEqual({ status: "pending" });
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringMatching(/\/heatmap\/hm_1$/),
      expect.anything(),
    );
  });
});
