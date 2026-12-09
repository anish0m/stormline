import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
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
    render(<CheckpointDetails label="B" checkpoint={CP} onClose={() => {}} />);
    const panel = screen.getByRole("region", { name: "Route B · mile 50.0" });
    expect(panel).toHaveTextContent("Severe");
    expect(panel).toHaveTextContent("Wind38 mph");
    expect(panel).toHaveTextContent("Gust (info)51 mph");
    expect(panel).toHaveTextContent("Rain0.10 in/hr");
    expect(panel).toHaveTextContent("Set by wind 38.4 mph, load 45,000 lb > 40,000.");
    expect(panel).toHaveTextContent("Covers 25.0 mi");
    expect(screen.getByRole("heading", { name: "Route B · mile 50.0" })).toHaveFocus();
  });

  it("explains Low and missing forecasts, and closes", async () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <CheckpointDetails label="A" checkpoint={{ ...CP, risk: "LOW" }} onClose={onClose} />,
    );
    expect(screen.getByText(/below the Moderate thresholds/)).toBeInTheDocument();
    rerender(
      <CheckpointDetails
        label="A"
        checkpoint={{ ...CP, risk: null, wind_mph: null, reasons: [] }}
        onClose={onClose}
      />,
    );
    expect(screen.getByText(/No forecast for this hour/)).toBeInTheDocument();
    expect(screen.getByText("Wind").nextSibling).toHaveTextContent("—");
    await userEvent.click(screen.getByRole("button", { name: "Close checkpoint details" }));
    expect(onClose).toHaveBeenCalled();
  });
});
