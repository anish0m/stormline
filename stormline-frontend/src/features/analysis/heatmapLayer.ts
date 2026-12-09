import { SolidPolygonLayer } from "@deck.gl/layers";
import type { RiskLevel } from "../../lib/api";
import { NO_DATA, type Heatmap, type HeatVariable } from "../../lib/heatmap";
import { RISK_RGB, type LonLat } from "../../lib/routeStyle";

export type Rgba = [number, number, number, number];

export interface HeatCell {
  index: number;
  polygon: LonLat[];
}

const LEVELS: RiskLevel[] = ["LOW", "MODERATE", "HIGH", "SEVERE", "NO_TRAVEL"];
// Low stays faint so the riskier weather and the route lines stand out
const ALPHA = [50, 110, 130, 150, 170];
const COLORS: Rgba[] = LEVELS.map((level, i) => [...RISK_RGB[level], ALPHA[i]]);
const TRANSPARENT: Rgba = [0, 0, 0, 0];

/** Fill colour for a level 0..4; cells without a forecast are not drawn. */
export function heatColor(level: number): Rgba {
  return level === NO_DATA ? TRANSPARENT : (COLORS[level] ?? TRANSPARENT);
}

const cellCache = new WeakMap<Heatmap, HeatCell[]>();

/** One square per grid cell, centred on its point; built once per heatmap. */
export function heatCells(heatmap: Heatmap): HeatCell[] {
  let cells = cellCache.get(heatmap);
  if (!cells) {
    const half = heatmap.spacing / 2;
    cells = heatmap.cells.map(([lat, lon], index) => ({
      index,
      polygon: [
        [lon - half, lat - half],
        [lon + half, lat - half],
        [lon + half, lat + half],
        [lon - half, lat + half],
      ],
    }));
    cellCache.set(heatmap, cells);
  }
  return cells;
}

/**
 * SR-HM-6: the cell geometry stays the same object, so moving the hour or switching the
 * variable only recomputes the fill colour attribute.
 */
export function heatmapLayer(
  heatmap: Heatmap,
  variable: HeatVariable,
  hour: number,
  visible = true,
) {
  const levels = heatmap.levels[variable];
  const offset = Math.min(Math.max(hour, 0), heatmap.hours - 1) * heatmap.cells.length;
  return new SolidPolygonLayer<HeatCell>({
    id: "heatmap",
    data: heatCells(heatmap),
    visible,
    getPolygon: (cell) => cell.polygon,
    getFillColor: (cell) => heatColor(levels[offset + cell.index]),
    updateTriggers: { getFillColor: [variable, offset] },
  });
}
