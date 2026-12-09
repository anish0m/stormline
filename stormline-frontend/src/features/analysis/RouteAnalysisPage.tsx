import { BottomSheet } from "../../components/BottomSheet";
import type { TripPlan } from "../../lib/api";
import type { TripDraft } from "../trip/tripForm";

interface RouteAnalysisPageProps {
  plan: TripPlan;
  draft: TripDraft;
  onEditTrip: () => void;
}

/** Step 02 (ui-template/route-analysis.html). The map and comparison arrive in E3-2..E3-4. */
export function RouteAnalysisPage({ plan, draft, onEditTrip }: RouteAnalysisPageProps) {
  return (
    <>
      <header className="app-header">
        <div className="brand" aria-label="StormLine">
          Storm<span>Line</span>
        </div>
        <button type="button" className="secondary" onClick={onEditTrip}>
          Edit trip
        </button>
      </header>
      <main className="app-main">
        <h1>
          {draft.origin?.label} → {draft.destination?.label}
        </h1>
        <BottomSheet title="Compare routes">
          <p>{plan.explanation}</p>
          <ul>
            {plan.routes.map((route) => (
              <li key={route.label}>
                {route.label}: {route.distance_mi} mi
              </li>
            ))}
          </ul>
        </BottomSheet>
      </main>
    </>
  );
}
