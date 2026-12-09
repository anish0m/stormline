import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, it, vi } from "vitest";
import App from "./App";
import type { Checkpoint, TripPlan } from "./lib/api";
import { expectAccessible } from "./test/axe";
import { stubFetch } from "./test/api";

const SUMMARY = {
  no_travel_mi: 0,
  severe_mi: 0,
  high_mi: 0,
  avg_risk: 0,
  unknown_mi: 0,
  worst: "LOW",
};
const CHECKPOINT = {
  idx: 1,
  mile: 25,
  segment_mi: 25,
  eta: "2026-12-09T14:15:00Z",
  forecast_hour: "2026-12-09T14:00:00Z",
  wind_mph: 57,
  gust_mph: 60,
  rain_in_hr: 0,
  snow_in_hr: 0,
  risk: "NO_TRAVEL",
  reasons: ["wind 57.0 mph"],
} as unknown as Checkpoint;
const route = (label: string, rank: number) => ({
  label,
  rank,
  eligible: false,
  distance_mi: 100,
  duration_s: 6000,
  arrival_at: "2026-12-09T16:00:00Z",
  checkpoints: [CHECKPOINT],
  summary: { ...SUMMARY, no_travel_mi: 25, worst: "NO_TRAVEL" },
});
const UNSAFE = {
  plan_id: "pl_1",
  status: "no_safe_route",
  recommended: null,
  explanation: "No route is safe",
  routes: [route("A", 1), route("B", 2)],
  heatmap: { id: "hm_1", status: "pending" },
} as unknown as TripPlan;

vi.mock("./features/analysis/RouteMap", () => ({
  RouteMap: ({ onSelect }: { onSelect: (label: string, cp?: Checkpoint) => void }) => (
    <div role="region" aria-label="Route map">
      <button type="button" onClick={() => onSelect("A", CHECKPOINT)}>
        Map checkpoint
      </button>
    </div>
  ),
}));

afterEach(() => vi.unstubAllGlobals());

describe("accessibility (axe)", () => {
  it("planner with field errors", async () => {
    const user = userEvent.setup();
    render(<App />);
    await expectAccessible();
    await user.clear(screen.getByLabelText("Load weight (lb)"));
    await user.click(screen.getByRole("button", { name: "Generate routes →" }));
    await expectAccessible();
  });

  it("analysis page with the warning, panels and risk guide", async () => {
    stubFetch([200, UNSAFE]);
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: /Denver → Cheyenne/ }));
    await user.click(screen.getByRole("button", { name: "Generate routes →" }));
    await screen.findByRole("dialog", { name: "Unsafe travel conditions" });
    await expectAccessible();
    await user.click(screen.getByRole("button", { name: "Review alternatives" }));
    await user.click(screen.getByRole("button", { name: "Route A details" }));
    await expectAccessible();
    await user.click(screen.getByRole("button", { name: "Map checkpoint" }));
    await expectAccessible();
    await user.click(screen.getByRole("button", { name: "Risk guide" }));
    await expectAccessible();
  });
});
