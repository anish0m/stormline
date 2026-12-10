import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { PlannedRoute, TripPlan } from "../../lib/api";
import { RouteDetails } from "./RouteDetails";

const ROUTE = {
  label: "A",
  eligible: true,
  synthetic: true,
  distance_mi: 206,
  duration_s: 14520,
  arrival_at: "2026-12-09T16:28:00Z",
  checkpoints: [{}, {}, {}],
  summary: {
    no_travel_mi: 0,
    severe_mi: 0,
    high_mi: 12.5,
    avg_risk: 0.4,
    unknown_mi: 0,
    worst: "HIGH",
  },
} as unknown as PlannedRoute;
const PLAN = { recommended: "A", explanation: "Route A: severe miles 0.0 vs 25.0" } as TripPlan;

describe("RouteDetails", () => {
  it("lists the route's numbers and the reasoning", () => {
    const { container } = render(<RouteDetails route={ROUTE} plan={PLAN} />);
    const panel = container.firstElementChild as HTMLElement;
    expect(panel).toHaveTextContent("Recommended");
    expect(panel).toHaveTextContent("Drive time4 h 2 min");
    expect(panel).toHaveTextContent("Worst riskHigh");
    expect(panel).toHaveTextContent("High12.5 mi");
    expect(panel).toHaveTextContent("Average risk0.40 / 4");
    expect(panel).toHaveTextContent("Checkpoints3");
    expect(screen.getByRole("heading", { name: "Recommendation reasoning" })).toBeInTheDocument();
    expect(panel).toHaveTextContent(PLAN.explanation);
    expect(panel).toHaveTextContent("detour waypoint");
  });
});
