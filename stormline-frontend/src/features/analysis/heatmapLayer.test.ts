import { afterEach, describe, expect, it, vi } from "vitest";
import { NO_DATA, type Heatmap } from "../../lib/heatmap";
import { RISK_RGB } from "../../lib/routeStyle";
import {
  heatColor,
  heatGrid,
  heatImage,
  heatmapLayer,
  peakLevel,
  PX_PER_CELL,
} from "./heatmapLayer";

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
    // hour 0: SW Low, SE Moderate, NW Severe, NE No Travel; hour 1: no forecast
    risk: Uint8Array.from([0, 1, 3, 4, NO_DATA, NO_DATA, NO_DATA, NO_DATA]),
    wind: Uint8Array.from([0, 0, 0, 0, 2, 0, 0, 0]),
    rain: new Uint8Array(8),
    snow: new Uint8Array(8),
  },
};
const PAD = 4; // ceil(CORE + 4 / FALLOFF) clear cells on each side

/** RGBA at the centre of cell (col, row from the south) */
function atCell(image: ReturnType<typeof heatImage>, col: number, row: number) {
  const x = Math.floor((PAD + col + 0.5) * PX_PER_CELL);
  const y = Math.floor((PAD + 1 - row + 0.5) * PX_PER_CELL);
  const k = (y * image.width + x) * 4;
  return [...image.data.subarray(k, k + 4)];
}
const alpha = (rgba: number[]) => rgba[3];
const isClear = (image: ReturnType<typeof heatImage>) =>
  image.data.every((_, k) => k % 4 !== 3 || image.data[k] === 0);

describe("heatColor", () => {
  it("leaves Low clear and ramps up through the risk colours", () => {
    expect(heatColor(0)).toEqual([0, 0, 0, 0]);
    expect(heatColor(0.3)[3]).toBe(0);
    expect(heatColor(1)).toEqual([...RISK_RGB.MODERATE, 120]);
    expect(heatColor(4)).toEqual([...RISK_RGB.NO_TRAVEL, 210]);
    expect(heatColor(9)).toEqual(heatColor(4));
  });

  it("blends between levels and gets more opaque as risk rises", () => {
    const [r] = heatColor(1.5);
    expect(r).toBeGreaterThanOrEqual(Math.min(RISK_RGB.MODERATE[0], RISK_RGB.HIGH[0]));
    expect(r).toBeLessThanOrEqual(Math.max(RISK_RGB.MODERATE[0], RISK_RGB.HIGH[0]));
    const alphas = [0.5, 1, 2, 3, 4].map((v) => heatColor(v)[3]);
    expect(alphas).toEqual([...alphas].sort((a, b) => a - b));
  });
});

describe("heatGrid", () => {
  it("sizes the image and places it on the cell edges, padding included", () => {
    expect(heatGrid(HEATMAP)).toEqual({
      cols: 2,
      rows: 2,
      width: 2 + 2 * PAD,
      height: 2 + 2 * PAD,
      bounds: [-107.25, 36.75, -102.25, 41.75],
    });
  });

  it("is built once per heatmap", () => {
    expect(heatGrid(HEATMAP)).toBe(heatGrid(HEATMAP));
  });

  it("rejects a grid that is not a full rectangle", () => {
    expect(() => heatGrid({ ...HEATMAP, cells: HEATMAP.cells.slice(0, 3) })).toThrow(/rectangular/);
  });
});

describe("heatImage", () => {
  const image = heatImage(HEATMAP, "risk", 0);

  it("covers the padded grid", () => {
    expect(image.width).toBe((2 + 2 * PAD) * PX_PER_CELL);
    expect(image.data).toHaveLength(image.width * image.height * 4);
  });

  it("keeps each storm's core deepest, with the north row at the top", () => {
    const ne = atCell(image, 1, 1);
    // the light blur only shaves the very top of the No Travel core
    RISK_RGB.NO_TRAVEL.forEach((c, i) => expect(Math.abs(ne[i] - c)).toBeLessThan(20));
    expect(alpha(ne)).toBeGreaterThan(alpha(atCell(image, 0, 1))); // NW Severe
    expect(alpha(atCell(image, 0, 1))).toBeGreaterThan(alpha(atCell(image, 1, 0))); // SE Moderate
  });

  it("fades out to clear before the image edge", () => {
    const corner = [...image.data.subarray(0, 4)];
    expect(corner).toEqual([0, 0, 0, 0]);
    const lastRow = image.data.subarray((image.height - 1) * image.width * 4);
    expect(lastRow.every((_, k) => k % 4 !== 3 || lastRow[k] === 0)).toBe(true);
  });

  it("is clear when the corridor is Low or has no forecast", () => {
    expect(isClear(heatImage(HEATMAP, "rain", 0))).toBe(true);
    expect(isClear(heatImage(HEATMAP, "risk", 1))).toBe(true);
  });

  it("reads the chosen variable and hour", () => {
    expect(alpha(atCell(heatImage(HEATMAP, "wind", 1), 0, 0))).toBeGreaterThan(0);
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
  afterEach(() => vi.unstubAllGlobals());

  it("places the painted image on the grid in lon/lat", () => {
    // jsdom has no ImageData; stand in for the browser's
    class FakeImageData {
      data: Uint8ClampedArray;
      width: number;
      height: number;
      constructor(data: Uint8ClampedArray, width: number, height: number) {
        this.data = data;
        this.width = width;
        this.height = height;
      }
    }
    vi.stubGlobal("ImageData", FakeImageData);
    const layer = heatmapLayer(HEATMAP, "risk", 0);
    expect(layer.id).toBe("heatmap");
    expect(layer.props.bounds).toEqual([-107.25, 36.75, -102.25, 41.75]);
    expect(layer.props._imageCoordinateSystem).toBe("lnglat");
    // always a real image: deck.gl cannot make a texture from null
    expect(layer.props.image).toMatchObject({ width: heatImage(HEATMAP, "risk", 0).width });
  });
});
