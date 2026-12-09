import { describe, expect, it } from "vitest";
import type { Checkpoint, PlannedRoute, RiskLevel } from "./api";
import { RISK_RGB, UNKNOWN_RGB, riskRgb, riskSegments, routesBounds } from "./routeStyle";

// one degree of longitude on the equator ≈ 69.09 mi
const line = (n: number): [number, number][] => Array.from({ length: n }, (_, i) => [i, 0]);

function cp(mile: number, risk: RiskLevel | null): Checkpoint {
  return {
    idx: 0,
    mile,
    lat: 0,
    lon: 0,
    segment_mi: 0,
    eta: "",
    forecast_hour: "",
    wind_mph: null,
    gust_mph: null,
    rain_in_hr: null,
    snow_in_hr: null,
    risk,
    reasons: [],
  };
}

function route(coords: [number, number][], checkpoints: Checkpoint[]): PlannedRoute {
  return { geometry: { type: "LineString", coordinates: coords }, checkpoints } as PlannedRoute;
}

describe("riskRgb", () => {
  it("maps levels to palette colours and null to grey", () => {
    expect(riskRgb("SEVERE")).toBe(RISK_RGB.SEVERE);
    expect(riskRgb(null)).toBe(UNKNOWN_RGB);
  });
});

describe("riskSegments", () => {
  it("keeps one segment when the risk never changes", () => {
    const segs = riskSegments(route(line(4), [cp(0, "LOW"), cp(207, "LOW")]));
    expect(segs).toEqual([{ path: line(4), risk: "LOW" }]);
  });

  it("splits at the midpoint between checkpoints and shares the boundary vertex", () => {
    // vertices at ~0, 69, 138, 207 mi; checkpoints at 0 (LOW) and 207 (HIGH) → midpoint 103.6
    const segs = riskSegments(route(line(4), [cp(0, "LOW"), cp(207.3, "HIGH")]));
    expect(segs).toEqual([
      {
        path: [
          [0, 0],
          [1, 0],
          [2, 0],
        ],
        risk: "LOW",
      },
      {
        path: [
          [2, 0],
          [3, 0],
        ],
        risk: "HIGH",
      },
    ]);
  });

  it("does not start an empty segment on the last vertex", () => {
    const segs = riskSegments(route(line(3), [cp(0, "LOW"), cp(138, null)]));
    expect(segs.map((s) => s.risk)).toEqual(["LOW", null]);
    expect(segs[1].path).toEqual([
      [1, 0],
      [2, 0],
    ]);
    const tail = riskSegments(route(line(2), [cp(0, "LOW"), cp(69, "SEVERE")]));
    expect(tail).toEqual([{ path: line(2), risk: "LOW" }]);
  });

  it("handles no checkpoints and degenerate lines", () => {
    expect(riskSegments(route(line(3), []))).toEqual([{ path: line(3), risk: null }]);
    expect(riskSegments(route(line(1), [cp(0, "LOW")]))).toEqual([]);
  });
});

describe("routesBounds", () => {
  it("covers every route", () => {
    const a = route(
      [
        [-97, 32.8],
        [-97.5, 35.5],
      ],
      [],
    );
    const b = route(
      [
        [-96.2, 33],
        [-98, 34],
      ],
      [],
    );
    expect(routesBounds([a, b])).toEqual([
      [-98, 32.8],
      [-96.2, 35.5],
    ]);
  });

  it("is null without coordinates", () => {
    expect(routesBounds([])).toBeNull();
  });
});
