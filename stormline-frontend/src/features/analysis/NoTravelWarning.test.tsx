import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { Checkpoint, PlannedRoute, TripPlan } from "../../lib/api";
import { NoTravelWarning } from "./NoTravelWarning";
import { noSafeReason } from "./noSafeReason";

const cp = (mile: number, risk: Checkpoint["risk"], reasons: string[] = []) =>
  ({ mile, risk, reasons }) as Checkpoint;
const route = (label: string, rank: number, checkpoints: Checkpoint[]) =>
  ({ label, rank, checkpoints }) as PlannedRoute;
const plan = (routes: PlannedRoute[]) =>
  ({ status: "no_safe_route", recommended: null, routes }) as unknown as TripPlan;

describe("noSafeReason", () => {
  it("names the first No Travel checkpoint on the best-ranked route", () => {
    const p = plan([
      route("B", 2, [cp(10, "NO_TRAVEL", ["wind 60.0 mph"])]),
      route("A", 1, [cp(0, "LOW"), cp(25, "NO_TRAVEL", ["wind 57.0 mph"])]),
    ]);
    expect(noSafeReason(p)).toBe("Route A reaches No Travel at mile 25.0: wind 57.0 mph.");
  });

  it("falls back to missing forecasts", () => {
    expect(noSafeReason(plan([route("A", 1, [cp(0, null)])]))).toMatch(/No route has a forecast/);
  });
});

describe("NoTravelWarning", () => {
  it("shows the reason and reviews the alternatives", async () => {
    const onReview = vi.fn();
    render(
      <NoTravelWarning
        plan={plan([route("A", 1, [cp(5, "NO_TRAVEL", ["wind 56.0 mph"])])])}
        onReview={onReview}
      />,
    );
    expect(screen.getByText(/mile 5.0: wind 56.0 mph/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Review alternatives" }));
    expect(onReview).toHaveBeenCalled();
  });
});
