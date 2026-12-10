import type { PlannedRoute, RiskLevel, TripPlan } from "./api";
import { RISK_NAME } from "./checkpointText";

/** 18900 → "5 h 15 min"; under an hour → "45 min". */
export function formatDuration(seconds: number): string {
  const total = Math.round(seconds / 60);
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h ? `${h} h ${m} min` : `${m} min`;
}

export type RouteStatus = "Recommended" | "Alternative" | "Not advised";

/** Card tag: the API's pick, another safe route, or one with No Travel miles / no weather. */
export function routeStatus(route: PlannedRoute, plan: TripPlan): RouteStatus {
  if (route.label === plan.recommended) return "Recommended";
  return route.eligible ? "Alternative" : "Not advised";
}

/** Miles at each risk worth flagging, worst first, e.g. ["Severe 12.0 mi", "High 30.5 mi"]. */
export function exposure(route: PlannedRoute): string[] {
  const s = route.summary;
  const parts: [RiskLevel | null, number][] = [
    ["NO_TRAVEL", s.no_travel_mi],
    ["SEVERE", s.severe_mi],
    ["HIGH", s.high_mi],
    [null, s.unknown_mi],
  ];
  return parts
    .filter(([, mi]) => mi > 0)
    .map(([level, mi]) => `${level ? RISK_NAME[level] : "No forecast"} ${mi.toFixed(1)} mi`);
}

/** Routes in the API's rank order (best first). */
export const byRank = (routes: PlannedRoute[]) => [...routes].sort((a, b) => a.rank - b.rank);
