import { COORDINATE_SYSTEM } from "@deck.gl/core";
import { BitmapLayer } from "@deck.gl/layers";
import type { RiskLevel } from "../../lib/api";
import { NO_DATA, type Heatmap, type HeatVariable } from "../../lib/heatmap";
import { RISK_RGB } from "../../lib/routeStyle";

export type Rgba = [number, number, number, number];

const LEVELS: RiskLevel[] = ["LOW", "MODERATE", "HIGH", "SEVERE", "NO_TRAVEL"];
// ui-template: calm areas show the map; riskier weather shows as soft colour (about 0.6 opacity)
const ALPHA = [0, 140, 160, 175, 190];
const COLORS: Rgba[] = LEVELS.map((level, i) => [...RISK_RGB[level], ALPHA[i]]);
const TRANSPARENT: Rgba = [0, 0, 0, 0];

/** Fill colour for a level 0..4; Low and cells without a forecast stay clear. */
export function heatColor(level: number): Rgba {
  return level === NO_DATA ? TRANSPARENT : (COLORS[level] ?? TRANSPARENT);
}

/** Clear cells around the grid, so the blur fades out at the corridor edge. */
const PAD = 1;
/** Pixels per cell in the painted image. */
const PX_PER_CELL = 16;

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

/** One RGBA pixel per cell for this variable and hour, north row first (image order). */
export function heatPixels(heatmap: Heatmap, variable: HeatVariable, hour: number) {
  const { cols, rows, width, height } = heatGrid(heatmap);
  const levels = heatmap.levels[variable];
  const offset = clampHour(heatmap, hour) * heatmap.cells.length;
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < heatmap.cells.length; i++) {
    const x = PAD + (i % cols);
    const y = PAD + (rows - 1 - Math.floor(i / cols));
    pixels.set(heatColor(levels[offset + i]), (y * width + x) * 4);
  }
  return pixels;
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
 * Scale the cell pixels up with smoothing and a blur, so each cell becomes a soft blob like
 * the template's radial gradients. Needs OffscreenCanvas (absent in jsdom: no image there).
 */
function paint(grid: HeatGrid, pixels: Uint8ClampedArray<ArrayBuffer>): ImageData | null {
  if (typeof OffscreenCanvas === "undefined") return null;
  const small = new OffscreenCanvas(grid.width, grid.height);
  const big = new OffscreenCanvas(grid.width * PX_PER_CELL, grid.height * PX_PER_CELL);
  const smallCtx = small.getContext("2d");
  const ctx = big.getContext("2d", { willReadFrequently: true });
  if (!smallCtx || !ctx) return null;
  smallCtx.putImageData(new ImageData(pixels, grid.width, grid.height), 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  // half a cell: soft edges, while a lone No Travel cell still keeps its colour
  ctx.filter = `blur(${PX_PER_CELL * 0.5}px)`;
  ctx.drawImage(small, 0, 0, big.width, big.height);
  return ctx.getImageData(0, 0, big.width, big.height);
}

/**
 * SR-HM-6: the decoded levels are only looked up and repainted into one small image per
 * frame; no request and no geometry is rebuilt. The image is placed in lon/lat, so its rows
 * line up with the grid latitudes on the Mercator map.
 */
export function heatmapLayer(
  heatmap: Heatmap,
  variable: HeatVariable,
  hour: number,
  visible = true,
) {
  const grid = heatGrid(heatmap);
  return new BitmapLayer({
    id: "heatmap",
    image: visible ? paint(grid, heatPixels(heatmap, variable, hour)) : null,
    bounds: grid.bounds,
    visible,
    _imageCoordinateSystem: COORDINATE_SYSTEM.LNGLAT,
  });
}
