import { useMemo, useRef, useState } from "react";
import { BottomSheet } from "../../components/BottomSheet";
import { Modal } from "../../components/Modal";
import type { Checkpoint, RiskLevel, TripPlan } from "../../lib/api";
import { checkpointTitle } from "../../lib/checkpointText";
import { VARIABLE_NAME, type HeatVariable } from "../../lib/heatmap";
import type { TripDraft } from "../trip/tripForm";
import { byRank } from "../../lib/routeSummary";
import { CheckpointDetails } from "./CheckpointDetails";
import { HeatmapControls } from "./HeatmapControls";
import { ForecastSlider } from "./ForecastSlider";
import { heatmapLayer, peakLevel } from "./heatmapLayer";
import { NoTravelWarning } from "./NoTravelWarning";
import { RouteCard } from "./RouteCard";
import { RouteDetails } from "./RouteDetails";
import { RiskGuide } from "./RiskGuide";
import { tripLine } from "./tripLine";
import { truckLayer, truckPosition } from "./truckLayer";
import { RouteMap } from "./RouteMap";
import { useHeatmap, type HeatmapState } from "./useHeatmap";
import { useScrollMore } from "./useScrollMore";
import "./RouteAnalysisPage.css";

interface RouteAnalysisPageProps {
  plan: TripPlan;
  draft: TripDraft;
  onEditTrip: () => void;
}

/** The one details modal (ui-template route/checkpoint details panels): a route or a checkpoint. */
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

/** One line under the legend: loading, failure, a calm corridor, or what a variable layer means. */
function heatStatus(
  heat: HeatmapState,
  visible: boolean,
  variable: HeatVariable,
  hour: number,
): string {
  if (!visible) return "";
  if (heat.status === "loading") return "Loading the weather overlay…";
  if (heat.status === "error") return heat.message;
  const name = VARIABLE_NAME[variable];
  const peak = peakLevel(heat.heatmap, variable, hour);
  if (peak === null) return "No forecast for the corridor at this hour.";
  const parts = [];
  // Low cells are left clear, so say so instead of showing an empty map
  if (peak === 0) parts.push(`${name} is Low across the corridor at this hour.`);
  if (variable !== "risk")
    parts.push(`${name} alone, against the brief's thresholds. Risk adds the load rules.`);
  return parts.join(" ");
}

/** Step 02 (ui-template/route-analysis.html). */
export function RouteAnalysisPage({ plan, draft, onEditTrip }: RouteAnalysisPageProps) {
  const [selected, setSelected] = useState(plan.recommended ?? plan.routes[0]?.label ?? null);
  const [panel, setPanel] = useState<Panel>(null);
  const cardsBox = useRef<HTMLDivElement>(null);
  const moreBelow = useScrollMore(cardsBox);
  const [guideOpen, setGuideOpen] = useState(false);
  const [warningOpen, setWarningOpen] = useState(plan.status === "no_safe_route");
  const heat = useHeatmap(plan.heatmap.id);
  const [overlay, setOverlay] = useState(true);
  const [variable, setVariable] = useState<HeatVariable>("risk");
  const [hour, setHour] = useState(0);
  // overlay off = no heatmap layer at all (and no repaint while it is off)
  const heatLayer = useMemo(
    () => (heat.status === "ready" && overlay ? heatmapLayer(heat.heatmap, variable, hour) : null),
    [heat, variable, overlay, hour],
  );
  // N-3: where the truck on the selected route is at the slider's hour
  const truck = useMemo(() => {
    const route = plan.routes.find((r) => r.label === selected);
    if (heat.status !== "ready" || !route) return null;
    const position = truckPosition(route, Date.parse(heat.heatmap.start) + hour * 3_600_000);
    return position && truckLayer(position);
  }, [plan.routes, selected, heat, hour]);
  const panelRoute = panel?.kind === "route" && plan.routes.find((r) => r.label === panel.label);
  const panelCheckpoint = panel?.kind === "checkpoint" ? panel : null;
  const panelTitle = panelRoute
    ? `Route ${panelRoute.label} details`
    : panelCheckpoint
      ? checkpointTitle(panelCheckpoint.label, panelCheckpoint.checkpoint)
      : "";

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
        <div className="workspace">
          <section className="mapcard" aria-labelledby="map-title">
            <div className="map-head">
              <div>
                <h2 id="map-title">Route &amp; weather map</h2>
                <small className="muted">Interactive corridor preview</small>
              </div>
              <HeatmapControls
                visible={overlay}
                onVisibleChange={setOverlay}
                variable={variable}
                onVariableChange={setVariable}
              />
            </div>
            <RouteMap
              routes={plan.routes}
              selected={selected}
              onSelect={pickOnMap}
              heatmap={heatLayer}
              truck={truck}
            />
            {heat.status === "ready" && (
              <ForecastSlider
                hours={heat.heatmap.hours}
                start={heat.heatmap.start}
                hour={hour}
                onHourChange={setHour}
              />
            )}
            <ul className="legend" aria-label="Risk levels">
              {LEGEND.map(([level, name]) => (
                <li key={level} data-risk={level}>
                  {name}
                </li>
              ))}
            </ul>
            <p className="muted heat-status" role="status">
              {heatStatus(heat, overlay, variable, hour)}
            </p>
            <p className="muted map-hint">
              Click a checkpoint to see its weather at the truck&apos;s arrival time.
            </p>
          </section>
          <BottomSheet title="Compare routes">
            <p className="muted">Ranked by weather risk first.</p>
            <p className="explanation">{plan.explanation}</p>
            <div ref={cardsBox} className="route-scroll" data-more={moreBelow}>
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
            </div>
          </BottomSheet>
        </div>
        <p className="notice page-notice">
          Risk levels are guidance from forecast weather, not a guarantee. Always follow official
          road and weather alerts.
        </p>
      </main>
      <Modal
        open={Boolean(panelRoute || panelCheckpoint)}
        title={panelTitle}
        onClose={() => setPanel(null)}
      >
        {panelRoute && <RouteDetails route={panelRoute} plan={plan} />}
        {panelCheckpoint && <CheckpointDetails checkpoint={panelCheckpoint.checkpoint} />}
      </Modal>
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
