import { PathLayer, ScatterplotLayer } from "@deck.gl/layers";
import type { Checkpoint, PlannedRoute, RiskLevel } from "../../lib/api";
import { riskRgb, riskSegments, type LonLat } from "../../lib/routeStyle";

export interface RouteRun {
  label: string;
  path: LonLat[];
  risk: RiskLevel | null;
  selected: boolean;
}

/** Every route split into risk runs; the selected route last so it draws on top. */
export function routeRuns(routes: PlannedRoute[], selected: string | null): RouteRun[] {
  const runs = routes.flatMap((route) =>
    riskSegments(route).map((seg) => ({
      label: route.label,
      ...seg,
      selected: route.label === selected,
    })),
  );
  return [...runs.filter((r) => !r.selected), ...runs.filter((r) => r.selected)];
}

export interface CheckpointDot {
  label: string;
  checkpoint: Checkpoint;
  selected: boolean;
}

/** Every route's checkpoints; the selected route's last so they draw on top. */
export function checkpointDots(routes: PlannedRoute[], selected: string | null): CheckpointDot[] {
  const dots = routes.flatMap((route) =>
    route.checkpoints.map((checkpoint) => ({
      label: route.label,
      checkpoint,
      selected: route.label === selected,
    })),
  );
  return [...dots.filter((d) => !d.selected), ...dots.filter((d) => d.selected)];
}

/** N-1: risk-coloured route lines on a white casing; other routes are thinner and faded. */
export function routeLayers(routes: PlannedRoute[], selected: string | null) {
  const runs = routeRuns(routes, selected);
  const width = (run: RouteRun) => (run.selected ? 7 : 4);
  const common = {
    data: runs,
    getPath: (run: RouteRun) => run.path,
    widthUnits: "pixels" as const,
    capRounded: true,
    jointRounded: true,
    updateTriggers: { getWidth: selected, getColor: selected },
  };
  return [
    new PathLayer<RouteRun>({
      ...common,
      id: "route-casing",
      getColor: [255, 255, 255, 230],
      getWidth: (run) => width(run) + 4,
    }),
    new PathLayer<RouteRun>({
      ...common,
      id: "route-lines",
      pickable: true,
      autoHighlight: true,
      highlightColor: [16, 24, 36, 60],
      getColor: (run) => [...riskRgb(run.risk), run.selected ? 255 : 130],
      getWidth: width,
    }),
    new ScatterplotLayer<CheckpointDot>({
      id: "checkpoints",
      data: checkpointDots(routes, selected),
      getPosition: (dot) => [dot.checkpoint.lon, dot.checkpoint.lat],
      getRadius: (dot) => (dot.selected ? 6 : 4),
      getFillColor: (dot) => [...riskRgb(dot.checkpoint.risk), dot.selected ? 255 : 150],
      getLineColor: [255, 255, 255, 255],
      radiusUnits: "pixels",
      lineWidthUnits: "pixels",
      getLineWidth: 2,
      stroked: true,
      pickable: true,
      autoHighlight: true,
      highlightColor: [16, 24, 36, 90],
      updateTriggers: { getRadius: selected, getFillColor: selected },
    }),
  ];
}
