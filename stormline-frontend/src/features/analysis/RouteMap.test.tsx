import type { Layer } from "@deck.gl/core";
import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlannedRoute } from "../../lib/api";
import { RouteMap } from "./RouteMap";

const maps = vi.hoisted(
  () => [] as { fitBounds: ReturnType<typeof vi.fn>; remove: ReturnType<typeof vi.fn> }[],
);
const overlays = vi.hoisted(
  () => [] as { props: Record<string, unknown>; setProps: ReturnType<typeof vi.fn> }[],
);

vi.mock("maplibre-gl", () => ({
  Map: vi.fn(function (this: Record<string, unknown>) {
    Object.assign(this, { addControl: vi.fn(), fitBounds: vi.fn(), remove: vi.fn() });
    maps.push(this as never);
  }),
  NavigationControl: vi.fn(),
  setWorkerUrl: vi.fn(),
}));
vi.mock("@deck.gl/mapbox", () => ({
  MapboxOverlay: vi.fn(function (this: Record<string, unknown>, props: Record<string, unknown>) {
    Object.assign(this, { props, setProps: vi.fn() });
    overlays.push(this as never);
  }),
}));

const ROUTES = [
  {
    label: "A",
    geometry: {
      type: "LineString",
      coordinates: [
        [-97, 32.8],
        [-97.5, 35.5],
      ],
    },
    checkpoints: [],
  },
] as unknown as PlannedRoute[];

function stubWebGL2(available: boolean) {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    (available ? {} : null) as never,
  );
}

beforeEach(() => {
  maps.length = 0;
  overlays.length = 0;
});
afterEach(() => vi.restoreAllMocks());

describe("RouteMap", () => {
  it("shows a message instead of a map without WebGL2", () => {
    stubWebGL2(false);
    render(<RouteMap routes={ROUTES} selected="A" onSelect={() => {}} />);
    expect(screen.getByRole("status")).toHaveTextContent("needs WebGL2");
    expect(maps).toHaveLength(0);
  });

  it("fits the routes, restyles on selection, selects on click (with the checkpoint) and cleans up", () => {
    stubWebGL2(true);
    const onSelect = vi.fn();
    const { rerender, unmount } = render(
      <RouteMap routes={ROUTES} selected="A" onSelect={onSelect} />,
    );
    expect(screen.queryByRole("status")).toBeNull();
    expect(maps).toHaveLength(1);
    expect(maps[0].fitBounds).toHaveBeenCalledWith(
      [
        [-97.5, 32.8],
        [-97, 35.5],
      ],
      { padding: 48, duration: 0 },
    );
    const [overlay] = overlays;
    expect(overlay.setProps).toHaveBeenCalledTimes(1);

    rerender(<RouteMap routes={ROUTES} selected={null} onSelect={onSelect} />);
    expect(maps).toHaveLength(1); // same map, only the layers change
    expect(overlay.setProps).toHaveBeenCalledTimes(2);

    const onClick = overlay.props.onClick as (info: { object?: unknown }) => void;
    onClick({});
    onClick({ object: { label: "A" } });
    expect(onSelect).toHaveBeenCalledExactlyOnceWith("A", undefined);
    const cp = { idx: 1 };
    onClick({ object: { label: "B", checkpoint: cp } });
    expect(onSelect).toHaveBeenLastCalledWith("B", cp);

    const tooltip = overlay.props.getTooltip as (info: object) => { text: string } | null;
    expect(tooltip({ layer: { id: "route-lines" }, object: { label: "A" } })).toBeNull();
    const checkpoint = {
      mile: 25,
      eta: "",
      risk: "LOW",
      wind_mph: null,
      gust_mph: null,
      rain_in_hr: null,
      snow_in_hr: null,
      reasons: [],
    };
    expect(
      tooltip({ layer: { id: "checkpoints" }, object: { label: "A", checkpoint } })?.text,
    ).toMatch(/^Route A · mile 25.0\nETA —\nRisk: Low/);

    unmount();
    expect(maps[0].remove).toHaveBeenCalled();
  });

  it("draws the heatmap under the routes and the truck on top without rebuilding the routes", () => {
    stubWebGL2(true);
    const heat = (hour: number) => ({ id: "heatmap", hour }) as unknown as Layer;
    const truck = { id: "truck" } as unknown as Layer;
    const { rerender } = render(
      <RouteMap routes={ROUTES} selected="A" onSelect={() => {}} heatmap={heat(0)} truck={truck} />,
    );
    const [overlay] = overlays;
    const layersAt = (call: number) =>
      (overlay.setProps.mock.calls[call][0] as { layers: unknown[] }).layers;
    expect(layersAt(0)[0]).toEqual(heat(0));
    expect(layersAt(0).map((l) => (l as { id: string }).id)).toEqual([
      "heatmap",
      "route-casing",
      "route-lines",
      "checkpoints",
      "truck",
    ]);

    rerender(
      <RouteMap routes={ROUTES} selected="A" onSelect={() => {}} heatmap={heat(1)} truck={truck} />,
    );
    expect(layersAt(1)[0]).toEqual(heat(1));
    // same route layer objects, so deck.gl keeps their geometry
    layersAt(1)
      .slice(1)
      .forEach((layer, i) => expect(layer).toBe(layersAt(0)[i + 1]));
  });
});
