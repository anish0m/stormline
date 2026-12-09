import { describe, expect, it } from "vitest";
import type { TripDraft } from "../trip/tripForm";
import { tripLine } from "./tripLine";

const DRAFT: TripDraft = {
  origin: null,
  destination: null,
  date: "2026-12-09",
  time: "14:00",
  load: "45000",
  interval: 25,
};

describe("tripLine", () => {
  it("summarises departure, load, interval and route count", () => {
    const line = tripLine(DRAFT, 3);
    expect(line).toMatch(/^Departs .*2:00/);
    expect(line).toContain(" · 45,000 lb · checkpoints every 25 mi · 3 routes");
  });

  it("skips a bad departure and uses the singular for one route", () => {
    expect(tripLine({ ...DRAFT, date: "" }, 1)).toBe(
      "45,000 lb · checkpoints every 25 mi · 1 route",
    );
  });
});
