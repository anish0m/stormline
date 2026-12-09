import { lazy, Suspense, useEffect, useState } from "react";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { TripPlannerPage } from "./features/trip/TripPlannerPage";
import type { TripDraft } from "./features/trip/tripForm";
import type { TripPlan } from "./lib/api";

// The analysis page carries MapLibre + deck.gl; split it out so the planner opens fast.
const loadAnalysis = () => import("./features/analysis/RouteAnalysisPage");
const RouteAnalysisPage = lazy(() =>
  loadAnalysis().then((m) => ({ default: m.RouteAnalysisPage })),
);

type Screen =
  { page: "planner"; draft?: TripDraft } | { page: "analysis"; plan: TripPlan; draft: TripDraft };

/** Two-step flow from ui-template: trip planner → route analysis. */
export default function App() {
  const [screen, setScreen] = useState<Screen>({ page: "planner" });

  // fetch the map code in the background once the planner is showing
  useEffect(() => {
    void loadAnalysis();
  }, []);

  if (screen.page === "analysis") {
    const back = () => setScreen({ page: "planner", draft: screen.draft });
    return (
      <ErrorBoundary onBack={back}>
        <Suspense fallback={<p className="app-loading">Loading map…</p>}>
          <RouteAnalysisPage plan={screen.plan} draft={screen.draft} onEditTrip={back} />
        </Suspense>
      </ErrorBoundary>
    );
  }
  return (
    <TripPlannerPage
      initial={screen.draft}
      onPlanned={(plan, draft) => setScreen({ page: "analysis", plan, draft })}
    />
  );
}
