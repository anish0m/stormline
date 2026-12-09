// Corridor heatmap (SRS SR-HM-4..6): fetch the compact payload once, decode it once.
import { request } from "./api";

/** N-4: the heatmap shows risk by default and can switch to one weather variable (FR-8.3). */
export const HEAT_VARIABLES = ["risk", "wind", "rain", "snow"] as const;
export type HeatVariable = (typeof HEAT_VARIABLES)[number];
export const VARIABLE_NAME: Record<HeatVariable, string> = {
  risk: "Risk",
  wind: "Wind",
  rain: "Rain",
  snow: "Snow",
};

/** Level index 0..4 (LOW..NO_TRAVEL), or NO_DATA where the cell had no forecast. */
export const NO_DATA = 255;
const RAW_MISSING = 65535;

export interface HeatmapPayload {
  status: "ready";
  grid: { spacing_deg: number; cells: [number, number][] }; // [lat, lon]
  hours: number;
  start: string; // forecast hour 0, UTC
  risk: string; // base64 Uint8, index = hour * cells + cell
  wind: string; // base64 Uint16 LE, mph x 10
  rain: string; // base64 Uint16 LE, in/hr x 1000
  snow: string; // base64 Uint16 LE, in/hr x 100
}

export type HeatmapResponse = { status: "pending" } | HeatmapPayload;

/** GET /api/heatmap/{id}: 202 {status: "pending"} until the job is done (SR-HM-5). */
export function getHeatmap(id: string, signal?: AbortSignal): Promise<HeatmapResponse> {
  return request<HeatmapResponse>(`/heatmap/${encodeURIComponent(id)}`, { signal });
}

export interface Heatmap {
  spacing: number;
  cells: [number, number][]; // [lat, lon]
  hours: number;
  start: string;
  /** level per variable at index hour * cells.length + cell */
  levels: Record<HeatVariable, Uint8Array>;
}

/**
 * Fixed-point lower bounds of MODERATE, HIGH, SEVERE and NO_TRAVEL for each variable
 * (the brief's thresholds). Rain and snow reach NO_TRAVEL only strictly above the last bound.
 */
const BANDS: Record<Exclude<HeatVariable, "risk">, { cuts: number[]; strictTop: boolean }> = {
  wind: { cuts: [250, 350, 450, 550], strictTop: false },
  rain: { cuts: [100, 250, 500, 1000], strictTop: true },
  snow: { cuts: [50, 100, 200, 300], strictTop: true },
};

/** The level a single variable reaches on its own; the risk layer adds the load rules. */
export function variableLevel(variable: Exclude<HeatVariable, "risk">, raw: number): number {
  if (raw === RAW_MISSING) return NO_DATA;
  const { cuts, strictTop } = BANDS[variable];
  if (strictTop ? raw > cuts[3] : raw >= cuts[3]) return 4;
  return cuts.slice(0, 3).filter((cut) => raw >= cut).length;
}

function bytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function uint16(base64: string): Uint16Array {
  const b = bytes(base64);
  const out = new Uint16Array(b.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = b[2 * i] | (b[2 * i + 1] << 8); // little-endian
  return out;
}

function levelsOf(variable: Exclude<HeatVariable, "risk">, base64: string): Uint8Array {
  return Uint8Array.from(uint16(base64), (raw) => variableLevel(variable, raw));
}

/** SR-HM-6: decode every layer to levels once, so a frame is only a lookup. */
export function decodeHeatmap(payload: HeatmapPayload): Heatmap {
  const levels: Record<HeatVariable, Uint8Array> = {
    risk: bytes(payload.risk),
    wind: levelsOf("wind", payload.wind),
    rain: levelsOf("rain", payload.rain),
    snow: levelsOf("snow", payload.snow),
  };
  const size = payload.grid.cells.length * payload.hours;
  for (const variable of HEAT_VARIABLES) {
    if (levels[variable].length !== size)
      throw new Error(`heatmap ${variable} layer is incomplete`);
  }
  return {
    spacing: payload.grid.spacing_deg,
    cells: payload.grid.cells,
    hours: payload.hours,
    start: payload.start,
    levels,
  };
}
