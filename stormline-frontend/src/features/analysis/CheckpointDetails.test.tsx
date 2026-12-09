import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Checkpoint } from "../../lib/api";
import { CheckpointDetails } from "./CheckpointDetails";

const CP: Checkpoint = {
  idx: 2,
  mile: 50,
  lat: 35,
  lon: -97,
  segment_mi: 25,
  eta: "2026-12-09T14:15:00Z",
  forecast_hour: "2026-12-09T14:00:00Z",
  wind_mph: 38.4,
  gust_mph: 51.2,
  rain_in_hr: 0.1,
  snow_in_hr: 0,
  risk: "SEVERE",
  reasons: ["wind 38.4 mph", "load 45,000 lb > 40,000"],
};

describe("CheckpointDetails", () => {
  it("shows the weather at the ETA and why the level was set", () => {
    const { container } = render(<CheckpointDetails checkpoint={CP} />);
    const panel = container.firstElementChild as HTMLElement;
    expect(panel).toHaveAttribute("data-risk", "SEVERE");
    expect(panel).toHaveTextContent("Severe");
    expect(panel).toHaveTextContent("Wind38 mph");
    expect(panel).toHaveTextContent("Gust (info)51 mph");
    expect(panel).toHaveTextContent("Rain0.10 in/hr");
    expect(panel).toHaveTextContent("Set by wind 38.4 mph, load 45,000 lb > 40,000.");
    expect(panel).toHaveTextContent("Covers 25.0 mi");
  });

  it("explains Low and missing forecasts", () => {
    const { rerender } = render(<CheckpointDetails checkpoint={{ ...CP, risk: "LOW" }} />);
    expect(screen.getByText(/below the Moderate thresholds/)).toBeInTheDocument();
    rerender(<CheckpointDetails checkpoint={{ ...CP, risk: null, wind_mph: null, reasons: [] }} />);
    expect(screen.getByText(/No forecast for this hour/)).toBeInTheDocument();
    expect(screen.getByText("No forecast", { selector: ".tag" })).toBeInTheDocument();
    expect(screen.getByText("Wind").nextSibling).toHaveTextContent("—");
  });
});
