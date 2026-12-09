import { useState } from "react";
import { BottomSheet } from "../../components/BottomSheet";
import { Modal } from "../../components/Modal";
import type { RiskLevel, TripPlan } from "../../lib/api";
import type { TripDraft } from "../trip/tripForm";
import { byRank } from "../../lib/routeSummary";
import { RouteCard } from "./RouteCard";
import { RouteDetails } from "./RouteDetails";
import { RiskGuide } from "./RiskGuide";
import { tripLine } from "./tripLine";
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

/** Step 02 (ui-template/route-analysis.html). */
export function RouteAnalysisPage({ plan, draft, onEditTrip }: RouteAnalysisPageProps) {
  const [selected, setSelected] = useState(plan.recommended ?? plan.routes[0]?.label ?? null);
  const [details, setDetails] = useState<string | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const detailRoute = plan.routes.find((r) => r.label === details);

  function showDetails(label: string) {
    setSelected(label);
    setDetails(label);
  }
  return (
    <>
      <header className="app-header">
        <div className="brand" aria-label="StormLine">
          Storm<span>Line</span>
        </div>
        <span>Weather-aware truck routing</span>
      </header>
      <main className="app-main">
        <div className="top">
          <div>
            <nav className="crumb" aria-label="Breadcrumb">
              <button type="button" className="link" onClick={onEditTrip}>
                Trip planner
              </button>{" "}
              / <span aria-current="page">Route analysis</span>
            </nav>
            <span className="step-tag">STEP 02 / 02 · ROUTE ANALYSIS</span>
            <h1>
              {draft.origin?.label} → {draft.destination?.label}
            </h1>
            <p className="muted">{tripLine(draft, plan.routes.length)}</p>
          </div>
          <div className="actions">
            <button type="button" className="primary" onClick={onEditTrip}>
              Edit trip
            </button>
            <button type="button" onClick={() => setGuideOpen(true)}>
              Risk guide
            </button>
          </div>
        </div>
        <p className="notice">
          Risk levels are guidance from forecast weather, not a guarantee. Always follow official
          road and weather alerts.
        </p>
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
            <p className="muted">Ranked by weather risk first.</p>
            <p className="explanation">{plan.explanation}</p>
            <ul className="route-cards">
              {byRank(plan.routes).map((route) => (
                <li key={route.label}>
                  <RouteCard
                    route={route}
                    plan={plan}
                    selected={route.label === selected}
                    onSelect={setSelected}
                    onDetails={showDetails}
                  />
                </li>
              ))}
            </ul>
            {detailRoute && (
              <RouteDetails route={detailRoute} plan={plan} onClose={() => setDetails(null)} />
            )}
          </BottomSheet>
        </div>
      </main>
      <Modal open={guideOpen} title="Weather risk guide" onClose={() => setGuideOpen(false)}>
        <RiskGuide />
      </Modal>
    </>
  );
}
