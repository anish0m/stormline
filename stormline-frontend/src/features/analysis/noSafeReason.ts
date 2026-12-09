import type { TripPlan } from "../../lib/api";
import { byRank } from "../../lib/routeSummary";

/** Why no route is safe: the first No Travel checkpoint on the best-ranked route, else missing forecasts. */
export function noSafeReason(plan: TripPlan): string {
  for (const route of byRank(plan.routes)) {
    const cp = route.checkpoints.find((c) => c.risk === "NO_TRAVEL");
    if (cp)
      return `Route ${route.label} reaches No Travel at mile ${cp.mile.toFixed(1)}: ${cp.reasons.join(", ")}.`;
  }
  return "No route has a forecast for every stretch at its arrival time.";
}
