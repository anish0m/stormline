import { PathLayer } from "@deck.gl/layers";
import type { PlannedRoute, RiskLevel } from "../../lib/api";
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
  ];
}
