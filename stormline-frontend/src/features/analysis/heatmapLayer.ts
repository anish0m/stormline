import { COORDINATE_SYSTEM } from "@deck.gl/core";
import { BitmapLayer } from "@deck.gl/layers";
import { NO_DATA, type Heatmap, type HeatVariable } from "../../lib/heatmap";
import { RISK_RGB } from "../../lib/routeStyle";

export type Rgba = [number, number, number, number];

/**
 * Colour ramp over the risk value 0..4, like a classic heatmap: Low stays clear, then
 * Moderate yellow, High orange, Severe red and No Travel maroon, each more opaque.
 */
const RAMP: [number, Rgba][] = [
  [0.3, [...RISK_RGB.MODERATE, 0]],
  [1, [...RISK_RGB.MODERATE, 120]],
  [2, [...RISK_RGB.HIGH, 160]],
  [3, [...RISK_RGB.SEVERE, 185]],
  [4, [...RISK_RGB.NO_TRAVEL, 210]],
];
const LUT_SIZE = 256;
const LUT: Rgba[] = Array.from({ length: LUT_SIZE }, (_, i) => rampColor((i / (LUT_SIZE - 1)) * 4));

function rampColor(value: number): Rgba {
  if (value <= RAMP[0][0]) return [0, 0, 0, 0];
  for (let i = 1; i < RAMP.length; i++) {
    const [to, high] = RAMP[i];
    if (value <= to) {
      const [from, low] = RAMP[i - 1];
      const t = (value - from) / (to - from);
      return low.map((c, k) => Math.round(c + (high[k] - c) * t)) as Rgba;
    }
  }
  return RAMP[RAMP.length - 1][1];
}

/** Colour of a risk value 0..4 (fractions in between blend); Low is clear. */
export function heatColor(value: number): Rgba {
  const i = Math.round((Math.min(Math.max(value, 0), 4) / 4) * (LUT_SIZE - 1));
  return LUT[i];
}

/** Each cell holds its level out to half a cell, so neighbours join into one area... */
export const CORE = 0.5;
/** ...then fades by this many levels per cell. */
export const FALLOFF = 1.2;
/** Clear cells around the grid: a No Travel cell fades out within CORE + 4 / FALLOFF cells. */
const PAD = Math.ceil(CORE + 4 / FALLOFF);
/** Image pixels per cell; the GPU smooths further when the map zooms in. */
export const PX_PER_CELL = 8;

export interface HeatGrid {
  cols: number;
  rows: number;
  /** image size in cells, padding included */
  width: number;
  height: number;
  /** [west, south, east, north] of the padded image, cell edges included */
  bounds: [number, number, number, number];
}

const gridCache = new WeakMap<Heatmap, HeatGrid>();

/** The backend grid is a full lat x lon product, south to north, west to east in a row. */
export function heatGrid(heatmap: Heatmap): HeatGrid {
  let grid = gridCache.get(heatmap);
  if (!grid) {
    const { cells, spacing } = heatmap;
    const rows = new Set(cells.map(([lat]) => lat)).size;
    const cols = cells.length / rows;
    if (!Number.isInteger(cols)) throw new Error("heatmap grid is not rectangular");
    const [south, west] = cells[0];
    const [north, east] = cells[cells.length - 1];
    const margin = spacing * (PAD + 0.5);
    grid = {
      cols,
      rows,
      width: cols + 2 * PAD,
      height: rows + 2 * PAD,
      bounds: [west - margin, south - margin, east + margin, north + margin],
    };
    gridCache.set(heatmap, grid);
  }
  return grid;
}

/**
 * SR-HM-6 frame, pure math: every cell above Low stamps a disc that keeps its own level out
 * to CORE and then fades by FALLOFF per cell; where cones meet the higher value wins. So a
 * storm keeps its deep core and fades out smoothly, like a classic heatmap. Each pixel is
 * then coloured from the ramp. A few milliseconds for a 300-cell grid.
 */
export function heatImage(heatmap: Heatmap, variable: HeatVariable, hour: number) {
  const { cols, rows, width: cw, height: ch } = heatGrid(heatmap);
  const width = cw * PX_PER_CELL;
  const height = ch * PX_PER_CELL;
  const value = new Float32Array(width * height);
  const levels = heatmap.levels[variable];
  const offset = clampHour(heatmap, hour) * heatmap.cells.length;
  for (let i = 0; i < heatmap.cells.length; i++) {
    const level = levels[offset + i];
    if (level === NO_DATA || level === 0) continue;
    // the cell centre in image pixels; the north row is at the top
    const cx = (PAD + (i % cols) + 0.5) * PX_PER_CELL;
    const cy = (PAD + rows - 1 - Math.floor(i / cols) + 0.5) * PX_PER_CELL;
    const reach = (CORE + level / FALLOFF) * PX_PER_CELL;
    const x0 = Math.max(0, Math.floor(cx - reach));
    const x1 = Math.min(width - 1, Math.ceil(cx + reach));
    const y0 = Math.max(0, Math.floor(cy - reach));
    const y1 = Math.min(height - 1, Math.ceil(cy + reach));
    for (let py = y0; py <= y1; py++) {
      for (let px = x0; px <= x1; px++) {
        const d = Math.hypot(px + 0.5 - cx, py + 0.5 - cy) / PX_PER_CELL;
        const v = level - FALLOFF * Math.max(0, d - CORE);
        const k = py * width + px;
        if (v > value[k]) value[k] = v;
      }
    }
  }
  // two box passes (about a Gaussian of half a cell) round off where the discs meet
  const blurred = boxBlur(boxBlur(value, width, height), width, height);
  const data = new Uint8ClampedArray(width * height * 4);
  for (let k = 0; k < blurred.length; k++) data.set(heatColor(blurred[k]), k * 4);
  return { data, width, height };
}

const BLUR = PX_PER_CELL / 2;

/** One box pass of radius BLUR along a line of n values (running sum: O(n)). */
function blurLine(
  src: Float32Array,
  dst: Float32Array,
  start: number,
  step: number,
  n: number,
): void {
  const span = 2 * BLUR + 1;
  let sum = 0;
  for (let i = 0; i <= Math.min(BLUR, n - 1); i++) sum += src[start + i * step];
  for (let i = 0; i < n; i++) {
    dst[start + i * step] = sum / span; // pixels beyond the edge count as clear
    const enter = i + BLUR + 1;
    const leave = i - BLUR;
    if (enter < n) sum += src[start + enter * step];
    if (leave >= 0) sum -= src[start + leave * step];
  }
}

/** Separable box blur of radius BLUR pixels, rows then columns. */
function boxBlur(src: Float32Array, width: number, height: number): Float32Array {
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  for (let y = 0; y < height; y++) blurLine(src, tmp, y * width, 1, width);
  for (let x = 0; x < width; x++) blurLine(tmp, out, x, width, height);
  return out;
}

/** The highest level any cell reaches at this hour, or null when no cell has a forecast. */
export function peakLevel(heatmap: Heatmap, variable: HeatVariable, hour: number): number | null {
  const size = heatmap.cells.length;
  const start = clampHour(heatmap, hour) * size;
  let peak: number | null = null;
  for (const level of heatmap.levels[variable].subarray(start, start + size)) {
    if (level !== NO_DATA && (peak === null || level > peak)) peak = level;
  }
  return peak;
}

function clampHour(heatmap: Heatmap, hour: number): number {
  return Math.min(Math.max(Math.round(hour), 0), heatmap.hours - 1);
}

/**
 * SR-HM-6: the decoded levels are only looked up and repainted into one small image per
 * frame; no request and no geometry is rebuilt. The image is placed in lon/lat, so its rows
 * line up with the grid latitudes on the Mercator map. To hide the overlay, leave the layer
 * out: deck.gl cannot turn a null image into a texture.
 */
export function heatmapLayer(heatmap: Heatmap, variable: HeatVariable, hour: number) {
  const grid = heatGrid(heatmap);
  // jsdom has no ImageData; there the layer only carries its placement
  let image: ImageData | undefined;
  if (typeof ImageData !== "undefined") {
    const { data, width, height } = heatImage(heatmap, variable, hour);
    image = new ImageData(data, width, height);
  }
  return new BitmapLayer({
    id: "heatmap",
    image,
    bounds: grid.bounds,
    _imageCoordinateSystem: COORDINATE_SYSTEM.LNGLAT,
  });
}
