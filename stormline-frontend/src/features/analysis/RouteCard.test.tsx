import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { PlannedRoute, TripPlan } from "../../lib/api";
import { RouteCard } from "./RouteCard";

const ROUTE = {
  label: "B",
  eligible: false,
  rank: 2,
  distance_mi: 107.34,
  duration_s: 6300,
  arrival_at: "2026-12-09T16:00:00Z",
  summary: {
    no_travel_mi: 12,
    severe_mi: 0,
    high_mi: 4.5,
    avg_risk: 1.2,
    unknown_mi: 0,
    worst: "NO_TRAVEL",
  },
} as PlannedRoute;
const PLAN = { recommended: "A" } as TripPlan;

describe("RouteCard", () => {
  it("shows status, distance, duration and risky miles", () => {
    render(
      <RouteCard
        route={ROUTE}
        plan={PLAN}
        selected={false}
        onSelect={() => {}}
        onDetails={() => {}}
      />,
    );
    const card = screen.getByRole("article", { name: "Route B" });
    expect(card).toHaveTextContent("Not advised");
    expect(card).toHaveTextContent("107.3 mi · 1 h 45 min");
    expect(card).toHaveTextContent("No travel 12.0 mi · High 4.5 mi");
  });

  it("says when a route has no high-risk miles", () => {
    const calm = { ...ROUTE, summary: { ...ROUTE.summary, no_travel_mi: 0, high_mi: 0 } };
    render(
      <RouteCard route={calm} plan={PLAN} selected onSelect={() => {}} onDetails={() => {}} />,
    );
    expect(screen.getByText("No high-risk miles")).toBeInTheDocument();
  });

  it("selects its route and opens its details", async () => {
    const onSelect = vi.fn();
    const onDetails = vi.fn();
    render(
      <RouteCard
        route={ROUTE}
        plan={PLAN}
        selected={false}
        onSelect={onSelect}
        onDetails={onDetails}
      />,
    );
    const button = screen.getByRole("button", { name: "Show Route B on the map" });
    expect(button).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(button);
    expect(onSelect).toHaveBeenCalledWith("B");
    await userEvent.click(screen.getByRole("button", { name: "Route B details" }));
    expect(onDetails).toHaveBeenCalledWith("B");
  });
});
