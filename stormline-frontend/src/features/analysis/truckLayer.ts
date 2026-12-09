import { ScatterplotLayer } from "@deck.gl/layers";
import type { PlannedRoute } from "../../lib/api";
import type { LonLat } from "../../lib/routeStyle";

/** When the route leaves: its arrival minus its drive time. */
export function departureMs(route: PlannedRoute): number {
  return Date.parse(route.arrival_at) - route.duration_s * 1000;
}

/**
 * N-3: where the truck is at a moment, from the provider's cumulative times (cum_s, seconds
 * since departure at each vertex). It waits at the origin before departure and at the
 * destination after arrival.
 */
export function truckPosition(route: PlannedRoute, atMs: number): LonLat | null {
  const coords = route.geometry.coordinates;
  const times = route.cum_s;
  if (coords.length === 0 || times.length !== coords.length) return null;
  const t = (atMs - departureMs(route)) / 1000;
  if (t <= times[0]) return coords[0];
  // binary search: the last vertex at or before t
  let lo = 0;
  let hi = times.length - 1;
  if (t >= times[hi]) return coords[hi];
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) lo = mid;
    else hi = mid;
  }
  const span = times[hi] - times[lo];
  const f = span > 0 ? (t - times[lo]) / span : 0;
  const [x0, y0] = coords[lo];
  const [x1, y1] = coords[hi];
  return [x0 + (x1 - x0) * f, y0 + (y1 - y0) * f];
}

/** A navy dot with a white ring for the truck, drawn on top of the routes (WebGL, no DOM). */
export function truckLayer(position: LonLat) {
  return new ScatterplotLayer<LonLat>({
    id: "truck",
    data: [position],
    getPosition: (p) => p,
    getRadius: 9,
    radiusUnits: "pixels",
    getFillColor: [0x17, 0x33, 0x4a],
    stroked: true,
    getLineColor: [255, 255, 255],
    lineWidthUnits: "pixels",
    getLineWidth: 3,
  });
}
