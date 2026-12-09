import type { TripPlan } from "../../lib/api";
import { noSafeReason } from "./noSafeReason";

interface NoTravelWarningProps {
  plan: TripPlan;
  onReview: () => void;
}

/** ui-template no-travel-warning-modal body, shown when the plan's status is no_safe_route. */
export function NoTravelWarning({ plan, onReview }: NoTravelWarningProps) {
  return (
    <div className="no-travel">
      <span className="tag danger">NO TRAVEL</span>
      <p>{noSafeReason(plan)}</p>
      <p className="notice danger">
        Do not treat any route as safe. Review the alternatives or change the departure time.
      </p>
      <button type="button" className="review" onClick={onReview}>
        Review alternatives
      </button>
    </div>
  );
}
