import { useState } from "react";
import { RouteAnalysisPage } from "./features/analysis/RouteAnalysisPage";
import { TripPlannerPage } from "./features/trip/TripPlannerPage";
import type { TripDraft } from "./features/trip/tripForm";
import type { TripPlan } from "./lib/api";

type Screen =
  { page: "planner"; draft?: TripDraft } | { page: "analysis"; plan: TripPlan; draft: TripDraft };

/** Two-step flow from ui-template: trip planner → route analysis. */
export default function App() {
  const [screen, setScreen] = useState<Screen>({ page: "planner" });

  if (screen.page === "analysis")
    return (
      <RouteAnalysisPage
        plan={screen.plan}
        draft={screen.draft}
        onEditTrip={() => setScreen({ page: "planner", draft: screen.draft })}
      />
    );
  return (
    <TripPlannerPage
      initial={screen.draft}
      onPlanned={(plan, draft) => setScreen({ page: "analysis", plan, draft })}
    />
  );
}
