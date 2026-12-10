import { describe, expect, it } from "vitest";
import type { PathLayer, ScatterplotLayer } from "@deck.gl/layers";
import type { Checkpoint, PlannedRoute } from "../../lib/api";
import { RISK_RGB, UNKNOWN_RGB } from "../../lib/routeStyle";
import {
  checkpointDots,
  routeLayers,
  routeRuns,
  type CheckpointDot,
  type RouteRun,
} from "./routeLayers";

const cp = (mile: number) => ({ mile, lat: 35, lon: -97, risk: "SEVERE" }) as Checkpoint;

function route(label: string, checkpoints: Checkpoint[] = []): PlannedRoute {
  return {
    label,
    geometry: {
      type: "LineString",
      coordinates: [
        [0, 0],
        [1, 0],
      ],
    },
    checkpoints,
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
  const [casing, lines, dots] = routeLayers(routes, "B") as [
    PathLayer<RouteRun>,
    PathLayer<RouteRun>,
    ScatterplotLayer<CheckpointDot>,
  ];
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

  it("adds pickable checkpoint dots above the lines", () => {
    expect(dots.id).toBe("checkpoints");
    expect(dots.props.pickable).toBe(true);
    const fill = dots.props.getFillColor as unknown as (d: CheckpointDot) => number[];
    const radius = dots.props.getRadius as unknown as (d: CheckpointDot) => number;
    const dot = (selected: boolean) => ({ label: "A", checkpoint: cp(0), selected });
    expect(fill(dot(true))).toEqual([...RISK_RGB.SEVERE, 255]);
    expect(radius(dot(true))).toBeGreaterThan(radius(dot(false)));
  });
});

describe("checkpointDots", () => {
  it("lists every route's checkpoints with the selected route last", () => {
    const dots = checkpointDots([route("A", [cp(0), cp(25)]), route("B", [cp(0)])], "A");
    expect(dots.map((d) => [d.label, d.checkpoint.mile, d.selected])).toEqual([
      ["B", 0, false],
      ["A", 0, true],
      ["A", 25, true],
    ]);
  });
});
