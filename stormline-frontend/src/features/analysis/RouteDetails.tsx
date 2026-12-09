import { useEffect, useRef } from "react";
import type { PlannedRoute, TripPlan } from "../../lib/api";
import { formatEta, RISK_NAME } from "../../lib/checkpointText";
import { formatDuration, routeStatus } from "../../lib/routeSummary";

interface RouteDetailsProps {
  route: PlannedRoute;
  plan: TripPlan;
  onClose: () => void;
}

const mi = (value: number) => `${value.toFixed(1)} mi`;

/** ui-template route-details-panel: every summary number for one route, plus the reasoning. */
export function RouteDetails({ route, plan, onClose }: RouteDetailsProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), [route.label]);

  const s = route.summary;
  const metrics: [string, string][] = [
    ["Distance", mi(route.distance_mi)],
    ["Drive time", formatDuration(route.duration_s)],
    ["Arrival", formatEta(route.arrival_at)],
    ["Worst risk", s.worst ? RISK_NAME[s.worst] : "No forecast"],
    ["No travel", mi(s.no_travel_mi)],
    ["Severe", mi(s.severe_mi)],
    ["High", mi(s.high_mi)],
    ["Average risk", s.avg_risk === null ? "—" : `${s.avg_risk.toFixed(2)} / 4`],
    ["No forecast", mi(s.unknown_mi)],
    ["Checkpoints", String(route.checkpoints.length)],
  ];
  return (
    <section className="route-details" aria-labelledby="route-details-title">
      <button type="button" className="close" aria-label="Close route details" onClick={onClose}>
        ×
      </button>
      <span className="tag">{routeStatus(route, plan)}</span>
      <h3 id="route-details-title" ref={heading} tabIndex={-1}>
        Route {route.label} details
      </h3>
      <dl className="metrics">
        {metrics.map(([name, value]) => (
          <div key={name} className="metric">
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <h4>Recommendation reasoning</h4>
      <p>{plan.explanation}</p>
      {route.synthetic && (
        <small>Alternative built through a detour waypoint, since the trip is over 100 km.</small>
      )}
    </section>
  );
}
