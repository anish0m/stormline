import type { PlannedRoute, RiskLevel } from "./api";

export type Rgb = [number, number, number];
export type LonLat = [number, number];

/** color-palette.css tokens --low … --stop; null (no forecast) is muted grey. */
export const RISK_RGB: Record<RiskLevel, Rgb> = {
  LOW: [0x16, 0x84, 0x5b],
  MODERATE: [0xb5, 0x8a, 0x00],
  HIGH: [0xc4, 0x5c, 0x14],
  SEVERE: [0xc7, 0x2f, 0x52],
  NO_TRAVEL: [0x80, 0x1b, 0x39],
};
export const UNKNOWN_RGB: Rgb = [0x62, 0x74, 0x8a];

export function riskRgb(risk: RiskLevel | null): Rgb {
  return risk ? RISK_RGB[risk] : UNKNOWN_RGB;
}

export interface RiskSegment {
  path: LonLat[];
  risk: RiskLevel | null;
}

const EARTH_RADIUS_MI = 3958.7613;
const rad = (deg: number) => (deg * Math.PI) / 180;

function haversineMi([lon1, lat1]: LonLat, [lon2, lat2]: LonLat): number {
  const a =
    Math.sin(rad(lat2 - lat1) / 2) ** 2 +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lon2 - lon1) / 2) ** 2;
  return 2 * EARTH_RADIUS_MI * Math.asin(Math.sqrt(a));
}

/**
 * N-1: split a route line into runs of one risk level. Each vertex takes the risk of the
 * checkpoint nearest to it along the route; neighbouring runs share their boundary vertex
 * so the line has no gaps.
 */
export function riskSegments(route: PlannedRoute): RiskSegment[] {
  const coords = route.geometry.coordinates;
  const cps = route.checkpoints;
  if (coords.length < 2) return [];
  if (cps.length === 0) return [{ path: coords, risk: null }];

  const segments: RiskSegment[] = [];
  let mile = 0;
  let cp = 0;
  let current: RiskSegment = { path: [coords[0]], risk: cps[0].risk };
  for (let i = 1; i < coords.length; i++) {
    mile += haversineMi(coords[i - 1], coords[i]);
    // advance while the next checkpoint is at least as close (midpoint goes to the later one)
    while (cp + 1 < cps.length && mile >= (cps[cp].mile + cps[cp + 1].mile) / 2) cp++;
    current.path.push(coords[i]);
    const risk = cps[cp].risk;
    if (risk !== current.risk && i < coords.length - 1) {
      segments.push(current);
      current = { path: [coords[i]], risk };
    }
  }
  segments.push(current);
  return segments;
}

/** [[west, south], [east, north]] around every route, for fitting the map view. */
export function routesBounds(routes: PlannedRoute[]): [LonLat, LonLat] | null {
  const all = routes.flatMap((r) => r.geometry.coordinates);
  if (all.length === 0) return null;
  const lons = all.map((p) => p[0]);
  const lats = all.map((p) => p[1]);
  return [
    [Math.min(...lons), Math.min(...lats)],
    [Math.max(...lons), Math.max(...lats)],
  ];
}
