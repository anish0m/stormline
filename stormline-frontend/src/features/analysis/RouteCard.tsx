import type { PlannedRoute, TripPlan } from "../../lib/api";
import { formatEta } from "../../lib/checkpointText";
import { exposure, formatDuration, routeStatus } from "../../lib/routeSummary";

interface RouteCardProps {
  route: PlannedRoute;
  plan: TripPlan;
  selected: boolean;
  onSelect: (label: string) => void;
  onDetails: (label: string) => void;
}

/** One route in "Compare routes" (ui-template .route card). */
export function RouteCard({ route, plan, selected, onSelect, onDetails }: RouteCardProps) {
  const status = routeStatus(route, plan);
  const risky = exposure(route);
  return (
    <article
      className={selected ? "route selected" : "route"}
      aria-labelledby={`route-${route.label}`}
      data-status={status}
    >
      <span className="tag">{status}</span>
      <h3 id={`route-${route.label}`}>Route {route.label}</h3>
      <p>
        {route.distance_mi.toFixed(1)} mi · {formatDuration(route.duration_s)}
        <br />
        <small>Arrive {formatEta(route.arrival_at)}</small>
      </p>
      <p className={risky.length ? "exposure" : "exposure calm"}>
        {risky.length ? risky.join(" · ") : "No high-risk miles"}
      </p>
      <div className="actions">
        <button
          type="button"
          className={selected ? undefined : "secondary"}
          aria-pressed={selected}
          aria-label={`Show Route ${route.label} on the map`}
          onClick={() => onSelect(route.label)}
        >
          {selected ? "On map" : "Show on map"}
        </button>
        <button
          type="button"
          className="secondary"
          aria-label={`Route ${route.label} details`}
          onClick={() => onDetails(route.label)}
        >
          Details
        </button>
      </div>
    </article>
  );
}
