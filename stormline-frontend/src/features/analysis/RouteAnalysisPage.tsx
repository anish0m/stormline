import { useState } from "react";
import { BottomSheet } from "../../components/BottomSheet";
import { Modal } from "../../components/Modal";
import type { Checkpoint, RiskLevel, TripPlan } from "../../lib/api";
import type { TripDraft } from "../trip/tripForm";
import { byRank } from "../../lib/routeSummary";
import { CheckpointDetails } from "./CheckpointDetails";
import { NoTravelWarning } from "./NoTravelWarning";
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

/** The one details panel under the cards (ui-template #panel): a route or a checkpoint. */
type Panel =
  | { kind: "route"; label: string }
  | { kind: "checkpoint"; label: string; checkpoint: Checkpoint }
  | null;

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
  const [panel, setPanel] = useState<Panel>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const [warningOpen, setWarningOpen] = useState(plan.status === "no_safe_route");
  const panelRoute = panel?.kind === "route" && plan.routes.find((r) => r.label === panel.label);

  function showRoute(label: string) {
    setSelected(label);
    setPanel({ kind: "route", label });
  }

  function pickOnMap(label: string, checkpoint?: Checkpoint) {
    setSelected(label);
    if (checkpoint) setPanel({ kind: "checkpoint", label, checkpoint });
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
            <RouteMap routes={plan.routes} selected={selected} onSelect={pickOnMap} />
            <ul className="legend" aria-label="Risk levels">
              {LEGEND.map(([level, name]) => (
                <li key={level} data-risk={level}>
                  {name}
                </li>
              ))}
            </ul>
            <p className="muted map-hint">
              Click a checkpoint to see its weather at the truck&apos;s arrival time.
            </p>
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
                    onDetails={showRoute}
                  />
                </li>
              ))}
            </ul>
            {panelRoute && (
              <RouteDetails route={panelRoute} plan={plan} onClose={() => setPanel(null)} />
            )}
            {panel?.kind === "checkpoint" && (
              <CheckpointDetails
                label={panel.label}
                checkpoint={panel.checkpoint}
                onClose={() => setPanel(null)}
              />
            )}
          </BottomSheet>
        </div>
      </main>
      <Modal open={guideOpen} title="Weather risk guide" onClose={() => setGuideOpen(false)}>
        <RiskGuide />
      </Modal>
      <Modal
        open={warningOpen}
        title="Unsafe travel conditions"
        onClose={() => setWarningOpen(false)}
      >
        <NoTravelWarning plan={plan} onReview={() => setWarningOpen(false)} />
      </Modal>
    </>
  );
}
