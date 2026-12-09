import { describe, expect, it } from "vitest";
import { NO_DATA, type Heatmap } from "../../lib/heatmap";
import { RISK_RGB } from "../../lib/routeStyle";
import { heatColor, heatGrid, heatmapLayer, heatPixels, peakLevel } from "./heatmapLayer";

/** 2 x 2 cells (south row first, west to east), 2 hours; index = hour * 4 + cell */
const HEATMAP: Heatmap = {
  spacing: 0.5,
  cells: [
    [39, -105],
    [39, -104.5],
    [39.5, -105],
    [39.5, -104.5],
  ],
  hours: 2,
  start: "2026-12-09T14:00:00Z",
  levels: {
    risk: Uint8Array.from([0, 1, 3, 4, NO_DATA, NO_DATA, NO_DATA, NO_DATA]),
    wind: Uint8Array.from([0, 0, 0, 0, 2, 0, 0, 0]),
    rain: new Uint8Array(8),
    snow: new Uint8Array(8),
  },
};

/** RGBA of image pixel (x, y); the image has one clear cell of padding on every side */
const pixel = (pixels: Uint8ClampedArray, x: number, y: number) => [
  ...pixels.subarray((y * 4 + x) * 4, (y * 4 + x) * 4 + 4),
];

describe("heatColor", () => {
  it("uses the risk palette and leaves Low and missing cells clear", () => {
    expect(heatColor(4)).toEqual([...RISK_RGB.NO_TRAVEL, 190]);
    expect(heatColor(1)[3]).toBeLessThan(heatColor(4)[3]);
    expect(heatColor(0)[3]).toBe(0);
    expect(heatColor(NO_DATA)).toEqual([0, 0, 0, 0]);
  });
});

describe("heatGrid", () => {
  it("sizes the image and places it on the cell edges, padding included", () => {
    expect(heatGrid(HEATMAP)).toEqual({
      cols: 2,
      rows: 2,
      width: 4,
      height: 4,
      bounds: [-105.75, 38.25, -103.75, 40.25],
    });
  });

  it("is built once per heatmap", () => {
    expect(heatGrid(HEATMAP)).toBe(heatGrid(HEATMAP));
  });

  it("rejects a grid that is not a full rectangle", () => {
    expect(() => heatGrid({ ...HEATMAP, cells: HEATMAP.cells.slice(0, 3) })).toThrow(/rectangular/);
  });
});

describe("heatPixels", () => {
  it("puts the north row at the top of the image", () => {
    const pixels = heatPixels(HEATMAP, "risk", 0);
    expect(pixel(pixels, 1, 1)).toEqual(heatColor(3)); // north-west
    expect(pixel(pixels, 2, 1)).toEqual(heatColor(4)); // north-east
    expect(pixel(pixels, 1, 2)).toEqual(heatColor(0)); // south-west
    expect(pixel(pixels, 2, 2)).toEqual(heatColor(1)); // south-east
    expect(pixel(pixels, 0, 0)).toEqual([0, 0, 0, 0]); // padding
  });

  it("reads the chosen variable and hour", () => {
    expect(pixel(heatPixels(HEATMAP, "wind", 1), 1, 2)).toEqual(heatColor(2));
  });
});

describe("peakLevel", () => {
  it("is the worst level at that hour, or null without any forecast", () => {
    expect(peakLevel(HEATMAP, "risk", 0)).toBe(4);
    expect(peakLevel(HEATMAP, "risk", 1)).toBeNull();
    expect(peakLevel(HEATMAP, "rain", 0)).toBe(0);
  });

  it("clamps the hour to the forecast range", () => {
    expect(peakLevel(HEATMAP, "wind", 99)).toBe(2);
    expect(peakLevel(HEATMAP, "risk", -3)).toBe(4);
  });
});

describe("heatmapLayer", () => {
  it("places the image on the grid in lon/lat", () => {
    const layer = heatmapLayer(HEATMAP, "risk", 0);
    expect(layer.id).toBe("heatmap");
    expect(layer.props.bounds).toEqual([-105.75, 38.25, -103.75, 40.25]);
    expect(layer.props._imageCoordinateSystem).toBe("lnglat");
    expect(layer.props.visible).toBe(true);
  });

  it("paints nothing while hidden", () => {
    const layer = heatmapLayer(HEATMAP, "risk", 0, false);
    expect(layer.props.visible).toBe(false);
    expect(layer.props.image).toBeNull();
  });
});
