import { useState } from "react";
import { BottomSheet } from "../../components/BottomSheet";
import type { RiskLevel, TripPlan } from "../../lib/api";
import type { TripDraft } from "../trip/tripForm";
import { RouteMap } from "./RouteMap";
import "./RouteAnalysisPage.css";

interface RouteAnalysisPageProps {
  plan: TripPlan;
  draft: TripDraft;
  onEditTrip: () => void;
}

const LEGEND: [RiskLevel, string][] = [
  ["LOW", "Low"],
  ["MODERATE", "Moderate"],
  ["HIGH", "High"],
  ["SEVERE", "Severe"],
  ["NO_TRAVEL", "No travel"],
];

/** Step 02 (ui-template/route-analysis.html). Route cards arrive in E3-4. */
export function RouteAnalysisPage({ plan, draft, onEditTrip }: RouteAnalysisPageProps) {
  const [selected, setSelected] = useState(plan.recommended ?? plan.routes[0]?.label ?? null);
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
        <div className="workspace">
          <section className="mapcard" aria-labelledby="map-title">
            <h2 id="map-title">Route &amp; weather map</h2>
            <RouteMap routes={plan.routes} selected={selected} onSelect={setSelected} />
            <ul className="legend" aria-label="Risk levels">
              {LEGEND.map(([level, name]) => (
                <li key={level} data-risk={level}>
                  {name}
                </li>
              ))}
            </ul>
          </section>
          <BottomSheet title="Compare routes">
            <p>{plan.explanation}</p>
            <ul className="route-picks">
              {plan.routes.map((route) => (
                <li key={route.label}>
                  <button
                    type="button"
                    aria-pressed={route.label === selected}
                    onClick={() => setSelected(route.label)}
                  >
                    Route {route.label}: {route.distance_mi} mi
                  </button>
                </li>
              ))}
            </ul>
          </BottomSheet>
        </div>
      </main>
    </>
  );
}
