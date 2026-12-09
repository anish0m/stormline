import type { Layer } from "@deck.gl/core";
import { MapboxOverlay } from "@deck.gl/mapbox";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Checkpoint, PlannedRoute } from "../../lib/api";
import { routesBounds } from "../../lib/routeStyle";
import { checkpointLines } from "../../lib/checkpointText";
import { routeLayers, type CheckpointDot, type RouteRun } from "./routeLayers";
import "./RouteMap.css";

// Vite pre-bundles maplibre-gl without its worker file, so point MapLibre at it explicitly
maplibregl.setWorkerUrl(workerUrl);

/** Free vector basemap, no key (CARTO Positron). */
export const BASEMAP_STYLE = "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json";

/** MapLibre 6 needs WebGL2; without it the page stays usable with a message instead. */
function supportsWebGL2(): boolean {
  try {
    return !!document.createElement("canvas").getContext("webgl2");
  } catch {
    return false;
  }
}

interface RouteMapProps {
  routes: PlannedRoute[];
  selected: string | null;
  /** a click on a route line gives its label; a click on a checkpoint also gives the checkpoint */
  onSelect: (label: string, checkpoint?: Checkpoint) => void;
  /** the weather overlay, drawn under the routes */
  heatmap?: Layer | null;
  /** N-3: the truck at the forecast hour, drawn on top */
  truck?: Layer | null;
}

/** MapLibre basemap with deck.gl route lines in WebGL (no DOM markers). */
export function RouteMap({
  routes,
  selected,
  onSelect,
  heatmap = null,
  truck = null,
}: RouteMapProps) {
  const container = useRef<HTMLDivElement>(null);
  const overlay = useRef<MapboxOverlay | null>(null);
  const onSelectRef = useRef(onSelect);
  const [supported] = useState(supportsWebGL2);

  useEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);

  useEffect(() => {
    if (!supported || !container.current) return;
    const map = new maplibregl.Map({
      container: container.current,
      style: BASEMAP_STYLE,
      center: [-98.5, 39.8],
      zoom: 3,
      attributionControl: { compact: true },
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");
    const deck = new MapboxOverlay({
      interleaved: false,
      layers: [],
      onClick: (info) => {
        // route runs and checkpoint dots both carry their route label
        const picked = info.object as RouteRun | CheckpointDot | undefined;
        if (picked)
          onSelectRef.current(picked.label, "checkpoint" in picked ? picked.checkpoint : undefined);
      },
      getTooltip: ({ object, layer }) =>
        layer?.id === "checkpoints" && object
          ? {
              text: checkpointLines(object.label, (object as CheckpointDot).checkpoint).join("\n"),
              className: "map-tooltip",
            }
          : null,
      getCursor: ({ isHovering }) => (isHovering ? "pointer" : "grab"),
    });
    map.addControl(deck);
    overlay.current = deck;

    const bounds = routesBounds(routes);
    if (bounds) map.fitBounds(bounds, { padding: 48, duration: 0 });

    return () => {
      overlay.current = null;
      map.remove();
    };
    // the map is created once per plan; selection changes only restyle the layers
  }, [routes, supported]);

  // kept between renders so a heatmap frame does not rebuild the route geometry
  const routeLayerList = useMemo(() => routeLayers(routes, selected), [routes, selected]);

  useEffect(() => {
    const deck = overlay.current;
    if (!deck) return;
    // SR-PERF-5: time from the layer update to the next painted frame (target 50 ms or less)
    const start = performance.now();
    deck.setProps({ layers: [heatmap, ...routeLayerList, truck] });
    const frame = requestAnimationFrame(() => performance.measure("map-layers", { start }));
    return () => cancelAnimationFrame(frame);
  }, [heatmap, routeLayerList, truck]);

  return (
    <div ref={container} className="route-map" role="region" aria-label="Route map">
      {!supported && (
        <p className="route-map-fallback" role="status">
          The map needs WebGL2, which this browser does not support. The route comparison still
          works.
        </p>
      )}
    </div>
  );
}
