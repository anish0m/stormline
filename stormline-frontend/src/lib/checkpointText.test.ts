import { describe, expect, it } from "vitest";
import type { Checkpoint } from "./api";
import { checkpointLines, checkpointTitle, formatEta } from "./checkpointText";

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

describe("formatEta", () => {
  it("formats a valid time and dashes an invalid one", () => {
    expect(formatEta(CP.eta)).toMatch(/\d{1,2}:15/);
    expect(formatEta("nope")).toBe("—");
  });
});

describe("checkpointLines", () => {
  it("shows place, ETA, risk, weather and reasons", () => {
    expect(checkpointLines("B", CP)).toEqual([
      "Route B · mile 50.0",
      `ETA ${formatEta(CP.eta)}`,
      "Risk: Severe",
      "Wind 38 mph (gust 51)",
      "Rain 0.10 in/hr · Snow 0.0 in/hr",
      "Because: wind 38.4 mph, load 45,000 lb > 40,000",
    ]);
  });

  it("leaves out reasons at LOW, where they repeat the weather", () => {
    const lines = checkpointLines("A", { ...CP, risk: "LOW", reasons: ["wind 1.5 mph"] });
    expect(lines.at(-1)).toBe("Rain 0.10 in/hr · Snow 0.0 in/hr");
  });

  it("marks missing weather as no forecast", () => {
    const lines = checkpointLines("A", {
      ...CP,
      risk: null,
      wind_mph: null,
      gust_mph: null,
      rain_in_hr: null,
      snow_in_hr: null,
      reasons: [],
    });
    expect(lines.slice(2)).toEqual(["Risk: No forecast", "Wind —", "Rain — · Snow —"]);
  });
});

describe("checkpointTitle", () => {
  it("names the route and the mile", () => {
    expect(checkpointTitle("B", { mile: 50 } as Checkpoint)).toBe("Route B · mile 50.0");
  });
});
