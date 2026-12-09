import { describe, expect, it } from "vitest";
import type { PlannedRoute } from "../../lib/api";
import { RISK_RGB, UNKNOWN_RGB } from "../../lib/routeStyle";
import { routeLayers, routeRuns, type RouteRun } from "./routeLayers";

function route(label: string): PlannedRoute {
  return {
    label,
    geometry: {
      type: "LineString",
      coordinates: [
        [0, 0],
        [1, 0],
      ],
    },
    checkpoints: [],
  } as unknown as PlannedRoute;
}

const routes = [route("A"), route("B"), route("C")];

describe("routeRuns", () => {
  it("draws the selected route last", () => {
    expect(routeRuns(routes, "A").map((r) => [r.label, r.selected])).toEqual([
      ["B", false],
      ["C", false],
      ["A", true],
    ]);
  });

  it("keeps the order when nothing is selected", () => {
    expect(routeRuns(routes, null).map((r) => r.label)).toEqual(["A", "B", "C"]);
  });
});

describe("routeLayers", () => {
  const [casing, lines] = routeLayers(routes, "B");
  const run = (selected: boolean, risk: RouteRun["risk"] = "HIGH"): RouteRun => ({
    label: "X",
    path: [],
    risk,
    selected,
  });
  type Accessor<T> = (run: RouteRun) => T;

  it("puts a wider white casing under pickable risk lines", () => {
    expect([casing.id, lines.id]).toEqual(["route-casing", "route-lines"]);
    expect(lines.props.pickable).toBe(true);
    expect(casing.props.pickable).toBe(false);
    const casingWidth = casing.props.getWidth as Accessor<number>;
    const lineWidth = lines.props.getWidth as Accessor<number>;
    expect(lineWidth(run(true))).toBeGreaterThan(lineWidth(run(false)));
    expect(casingWidth(run(true))).toBeGreaterThan(lineWidth(run(true)));
  });

  it("colours by risk and fades unselected routes", () => {
    const color = lines.props.getColor as unknown as Accessor<number[]>;
    expect(color(run(true))).toEqual([...RISK_RGB.HIGH, 255]);
    expect(color(run(false, null))).toEqual([...UNKNOWN_RGB, 130]);
  });
});
