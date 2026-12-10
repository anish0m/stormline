import { describe, expect, it } from "vitest";
import type { PlannedRoute } from "../../lib/api";
import { departureMs, truckLayer, truckPosition } from "./truckLayer";

// leaves 14:00Z, 1 h drive; 3 vertices at 0, 1200 and 3600 s
const ROUTE = {
  label: "A",
  arrival_at: "2026-12-09T15:00:00Z",
  duration_s: 3600,
  geometry: {
    type: "LineString",
    coordinates: [
      [-105, 39],
      [-104, 39],
      [-104, 40],
    ],
  },
  cum_s: [0, 1200, 3600],
} as unknown as PlannedRoute;
const DEPART = Date.parse("2026-12-09T14:00:00Z");
const at = (s: number) => DEPART + s * 1000;

describe("truckPosition", () => {
  it("departs at arrival minus drive time", () => {
    expect(departureMs(ROUTE)).toBe(DEPART);
  });

  it("follows the provider's times, not a constant speed", () => {
    expect(truckPosition(ROUTE, at(600))).toEqual([-104.5, 39]); // half of the first leg
    expect(truckPosition(ROUTE, at(1200))).toEqual([-104, 39]);
    expect(truckPosition(ROUTE, at(2400))).toEqual([-104, 39.5]); // half of the second leg
  });

  it("waits at the origin before departure and at the destination after arrival", () => {
    expect(truckPosition(ROUTE, at(-900))).toEqual([-105, 39]);
    expect(truckPosition(ROUTE, at(99_999))).toEqual([-104, 40]);
  });

  it("has no position without matching geometry and times", () => {
    expect(truckPosition({ ...ROUTE, cum_s: [0] }, at(0))).toBeNull();
  });
});

describe("truckLayer", () => {
  it("draws one dot at the position", () => {
    const layer = truckLayer([-104, 39]);
    expect(layer.id).toBe("truck");
    expect(layer.props.data).toEqual([[-104, 39]]);
  });
});
