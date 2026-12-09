import { describe, expect, it } from "vitest";
import type { PlannedRoute, TripPlan } from "./api";
import { byRank, exposure, formatDuration, routeStatus } from "./routeSummary";

const summary = {
  no_travel_mi: 0,
  severe_mi: 0,
  high_mi: 0,
  avg_risk: 0,
  unknown_mi: 0,
  worst: "LOW",
};
const route = (label: string, rank: number, eligible = true, extra = {}) =>
  ({ label, rank, eligible, summary: { ...summary, ...extra } }) as unknown as PlannedRoute;
const plan = { recommended: "B" } as TripPlan;

describe("formatDuration", () => {
  it("shows hours and minutes, or minutes alone", () => {
    expect(formatDuration(18900)).toBe("5 h 15 min");
    expect(formatDuration(3600)).toBe("1 h 0 min");
    expect(formatDuration(2700)).toBe("45 min");
  });
});

describe("routeStatus", () => {
  it("tags the pick, safe alternatives and ineligible routes", () => {
    expect(routeStatus(route("B", 1), plan)).toBe("Recommended");
    expect(routeStatus(route("A", 2), plan)).toBe("Alternative");
    expect(routeStatus(route("C", 3, false), plan)).toBe("Not advised");
  });
});

describe("exposure", () => {
  it("lists only non-zero risky miles, worst first", () => {
    const r = route("A", 1, false, { no_travel_mi: 5, high_mi: 30.46, unknown_mi: 2 });
    expect(exposure(r)).toEqual(["No travel 5.0 mi", "High 30.5 mi", "No forecast 2.0 mi"]);
    expect(exposure(route("B", 1))).toEqual([]);
  });
});

describe("byRank", () => {
  it("sorts best first without mutating", () => {
    const routes = [route("A", 3), route("B", 1), route("C", 2)];
    expect(byRank(routes).map((r) => r.label)).toEqual(["B", "C", "A"]);
    expect(routes[0].label).toBe("A");
  });
});
