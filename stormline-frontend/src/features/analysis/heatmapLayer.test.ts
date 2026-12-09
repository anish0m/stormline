import { describe, expect, it } from "vitest";
import { NO_DATA, type Heatmap } from "../../lib/heatmap";
import { RISK_RGB } from "../../lib/routeStyle";
import { heatCells, heatColor, heatmapLayer, type HeatCell } from "./heatmapLayer";

/** 2 cells x 2 hours, index = hour * 2 + cell */
const HEATMAP: Heatmap = {
  spacing: 0.5,
  cells: [
    [39.5, -105],
    [39.5, -104.5],
  ],
  hours: 2,
  start: "2026-12-09T14:00:00Z",
  levels: {
    risk: Uint8Array.from([0, 4, NO_DATA, 2]),
    wind: Uint8Array.from([1, 1, 3, 3]),
    rain: Uint8Array.from([0, 0, 0, 0]),
    snow: Uint8Array.from([0, 0, 0, 0]),
  },
};

const fill = (layer: ReturnType<typeof heatmapLayer>, cell: HeatCell) =>
  (layer.props.getFillColor as unknown as (cell: HeatCell) => number[])(cell);

describe("heatColor", () => {
  it("uses the risk palette, fainter for Low", () => {
    expect(heatColor(4)).toEqual([...RISK_RGB.NO_TRAVEL, 170]);
    expect(heatColor(0)[3]).toBeLessThan(heatColor(1)[3]);
  });

  it("leaves cells without a forecast transparent", () => {
    expect(heatColor(NO_DATA)).toEqual([0, 0, 0, 0]);
  });
});

describe("heatCells", () => {
  it("draws a square of the grid spacing around each cell", () => {
    expect(heatCells(HEATMAP)[1].polygon).toEqual([
      [-104.75, 39.25],
      [-104.25, 39.25],
      [-104.25, 39.75],
      [-104.75, 39.75],
    ]);
  });

  it("builds the cells once per heatmap", () => {
    expect(heatCells(HEATMAP)).toBe(heatCells(HEATMAP));
  });
});

describe("heatmapLayer", () => {
  it("colours each cell from the chosen variable at the chosen hour", () => {
    const [first, second] = heatCells(HEATMAP);
    const hour0 = heatmapLayer(HEATMAP, "risk", 0);
    expect(fill(hour0, first)).toEqual(heatColor(0));
    expect(fill(hour0, second)).toEqual(heatColor(4));
    const hour1 = heatmapLayer(HEATMAP, "risk", 1);
    expect(fill(hour1, first)).toEqual(heatColor(NO_DATA));
    expect(fill(hour1, second)).toEqual(heatColor(2));
    expect(fill(heatmapLayer(HEATMAP, "wind", 1), first)).toEqual(heatColor(3));
  });

  it("keeps the geometry and only retriggers the colours", () => {
    const a = heatmapLayer(HEATMAP, "risk", 0);
    const b = heatmapLayer(HEATMAP, "wind", 1);
    expect(b.props.data).toBe(a.props.data);
    expect(a.props.updateTriggers.getFillColor).not.toEqual(b.props.updateTriggers.getFillColor);
  });

  it("clamps the hour to the forecast range and can be hidden", () => {
    const [first] = heatCells(HEATMAP);
    expect(fill(heatmapLayer(HEATMAP, "risk", 99), first)).toEqual(heatColor(NO_DATA));
    expect(heatmapLayer(HEATMAP, "risk", 0, false).props.visible).toBe(false);
  });
});
