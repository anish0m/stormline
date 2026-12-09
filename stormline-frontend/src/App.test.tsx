import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import type { TripPlan } from "./lib/api";
import { MSG_LOAD } from "./features/trip/tripForm";
import { stubFetch } from "./test/api";

const PLAN = {
  plan_id: "pl_1",
  status: "ok",
  recommended: "A",
  explanation: "Route A: average risk 0.00 vs 0.15 on Route B",
  routes: [
    {
      label: "A",
      rank: 1,
      eligible: true,
      distance_mi: 100.7,
      duration_s: 6000,
      arrival_at: "2026-12-09T16:00:00Z",
      geometry: {
        type: "LineString",
        coordinates: [
          [-105, 39.7],
          [-104.8, 41.1],
        ],
      },
      cum_s: [0, 6000],
      checkpoints: [],
      summary: {
        no_travel_mi: 0,
        severe_mi: 0,
        high_mi: 0,
        avg_risk: 0,
        unknown_mi: 0,
        worst: "LOW",
      },
    },
    {
      label: "B",
      rank: 2,
      eligible: true,
      distance_mi: 107.3,
      duration_s: 6600,
      arrival_at: "2026-12-09T16:10:00Z",
      geometry: {
        type: "LineString",
        coordinates: [
          [-105, 39.7],
          [-104.8, 41.1],
        ],
      },
      cum_s: [0, 6600],
      summary: {
        no_travel_mi: 0,
        severe_mi: 0,
        high_mi: 0,
        avg_risk: 0,
        unknown_mi: 0,
        worst: "LOW",
      },
    },
  ],
  heatmap: { id: "hm_1", status: "pending" },
} as unknown as TripPlan;

const CHECKPOINT = {
  idx: 1,
  mile: 25,
  segment_mi: 25,
  eta: "2026-12-09T14:15:00Z",
  forecast_hour: "2026-12-09T14:00:00Z",
  wind_mph: 10,
  gust_mph: 15,
  rain_in_hr: 0,
  snow_in_hr: 0,
  risk: "LOW",
  reasons: [],
};

// WebGL is not available in jsdom; RouteMap has its own tests
vi.mock("./features/analysis/RouteMap", () => ({
  RouteMap: ({
    selected,
    onSelect,
    heatmap,
  }: {
    selected: string | null;
    onSelect: (label: string, checkpoint?: unknown) => void;
    heatmap?: object | null;
  }) => (
    <div
      role="region"
      aria-label="Route map"
      data-selected={selected ?? ""}
      data-heatmap={heatmap ? "shown" : "none"}
    >
      <button type="button" onClick={() => onSelect("B", CHECKPOINT)}>
        Map checkpoint
      </button>
    </div>
  ),
}));

afterEach(() => vi.unstubAllGlobals());

describe("App", () => {
  it("opens on the trip planner", () => {
    render(<App />);
    expect(screen.getByLabelText("StormLine")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("Plan your journey");
    expect(screen.getByRole("button", { name: "Generate routes →" })).toBeEnabled();
  });

  it("shows field errors after the first submit and clears them as they are fixed", async () => {
    const fetch = stubFetch();
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: /Denver → Cheyenne/ }));
    await user.clear(screen.getByLabelText("Load weight (lb)"));
    expect(screen.queryByRole("alert")).toBeNull(); // nothing before the first submit

    await user.click(screen.getByRole("button", { name: "Generate routes →" }));
    expect(screen.getByRole("alert")).toHaveTextContent(MSG_LOAD);
    expect(fetch).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText("Load weight (lb)"), "1000");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("plans a preset trip, shows the analysis, and returns to the filled form", async () => {
    const fetch = stubFetch([200, PLAN]);
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: /Denver → Cheyenne/ }));
    expect(screen.getByLabelText("Origin")).toHaveValue("Denver, CO, USA");
    expect(screen.getByLabelText("Load weight (lb)")).toHaveValue(45000);
    await user.click(screen.getByRole("button", { name: "Generate routes →" }));

    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(
      "Denver, CO, USA → Cheyenne, WY, USA",
    );
    const sheet = screen.getByRole("complementary", { name: "Compare routes" });
    expect(within(sheet).getByText(PLAN.explanation)).toBeInTheDocument();
    expect(within(sheet).getAllByRole("listitem")).toHaveLength(2);
    const map = screen.getByRole("region", { name: "Route map" });
    expect(map).toHaveAttribute("data-selected", "A"); // the recommended route
    const routeB = within(sheet).getByRole("button", { name: "Show Route B on the map" });
    await user.click(routeB);
    expect(routeB).toHaveAttribute("aria-pressed", "true");
    expect(map).toHaveAttribute("data-selected", "B");
    await user.click(within(sheet).getByRole("button", { name: "Route A details" }));
    const details = screen.getByRole("dialog", { name: "Route A details" });
    expect(details).toHaveTextContent("Recommendation reasoning");
    expect(map).toHaveAttribute("data-selected", "A"); // details also show it on the map
    await user.click(within(details).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.click(within(map).getByRole("button", { name: "Map checkpoint" }));
    expect(map).toHaveAttribute("data-selected", "B");
    const checkpoint = screen.getByRole("dialog", { name: "Route B · mile 25.0" });
    expect(checkpoint).toHaveTextContent("Covers");
    await user.click(within(checkpoint).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Risk guide" }));
    const guide = screen.getByRole("dialog", { name: "Weather risk guide" });
    await user.click(within(guide).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(
      JSON.parse((fetch.mock.calls[0] as unknown as [string, RequestInit])[1].body as string),
    ).toMatchObject({
      load_lb: 45000,
      interval_mi: 25,
    });

    await user.click(screen.getByRole("button", { name: "Edit trip" }));
    expect(screen.getByLabelText("Destination")).toHaveValue("Cheyenne, WY, USA");
  });

  it("loads the weather overlay, switches its layer and hides it", async () => {
    const ready = {
      status: "ready",
      grid: { spacing_deg: 0.5, cells: [[40, -105]] },
      hours: 1,
      start: "2026-12-09T14:00:00Z",
      risk: btoa("\x00"),
      wind: btoa("\x00\x00"),
      rain: btoa("\x00\x00"),
      snow: btoa("\x00\x00"),
    };
    const fetch = stubFetch([200, PLAN], [200, ready]);
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: /Denver → Cheyenne/ }));
    await user.click(screen.getByRole("button", { name: "Generate routes →" }));
    const map = await screen.findByRole("region", { name: "Route map" });
    await vi.waitFor(() => expect(map).toHaveAttribute("data-heatmap", "shown"));
    expect(fetch).toHaveBeenLastCalledWith(
      expect.stringMatching(/\/heatmap\/hm_1$/),
      expect.anything(),
    );

    // every cell is Low, so the map stays clear and the line says why
    expect(screen.getByRole("status")).toHaveTextContent(
      "Risk is Low across the corridor at this hour.",
    );
    await user.click(screen.getByRole("radio", { name: "Wind" }));
    expect(screen.getByRole("status")).toHaveTextContent(
      "Wind is Low across the corridor at this hour. Wind alone",
    );

    await user.click(screen.getByRole("checkbox", { name: "Weather overlay" }));
    expect(map).toHaveAttribute("data-heatmap", "none"); // the layer is removed, not emptied
    expect(screen.getByRole("group", { name: "Overlay shows" })).toBeDisabled();
    expect(fetch).toHaveBeenCalledTimes(2); // no request while switching
  });

  it("shows why the weather overlay is missing", async () => {
    stubFetch([200, PLAN], [503, { code: "provider_busy", message: "Weather service is busy" }]);
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: /Denver → Cheyenne/ }));
    await user.click(screen.getByRole("button", { name: "Generate routes →" }));
    expect(await screen.findByText("Weather service is busy")).toHaveAttribute("role", "status");
    expect(screen.getByRole("region", { name: "Route map" })).toHaveAttribute(
      "data-heatmap",
      "none",
    );
  });

  it("warns when no route is safe and closes on Review alternatives", async () => {
    const unsafe = {
      ...PLAN,
      status: "no_safe_route",
      recommended: null,
      routes: PLAN.routes.map((r) => ({
        ...r,
        eligible: false,
        checkpoints:
          r.label === "A" ? [{ ...CHECKPOINT, risk: "NO_TRAVEL", reasons: ["wind 57.0 mph"] }] : [],
      })),
    };
    stubFetch([200, unsafe]);
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: /Denver → Cheyenne/ }));
    await user.click(screen.getByRole("button", { name: "Generate routes →" }));
    const warning = await screen.findByRole("dialog", { name: "Unsafe travel conditions" });
    expect(warning).toHaveTextContent("Route A reaches No Travel at mile 25.0: wind 57.0 mph.");
    await user.click(within(warning).getByRole("button", { name: "Review alternatives" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows the server's message when planning fails", async () => {
    stubFetch([422, { code: "no_route", message: "No truck route found between these locations" }]);
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: /Chicago → Detroit/ }));
    await user.click(screen.getByRole("button", { name: "Generate routes →" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("No truck route found");
    expect(screen.getByRole("button", { name: "Generate routes →" })).toBeEnabled();
  });

  it("disables the button while planning", async () => {
    let finish: (r: Response) => void = () => {};
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>((resolve) => (finish = resolve))),
    );
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: /Chicago → Detroit/ }));
    await user.click(screen.getByRole("button", { name: "Generate routes →" }));
    expect(screen.getByRole("button", { name: "Planning routes…" })).toBeDisabled();
    finish(new Response(JSON.stringify({ code: "x", message: "boom" }), { status: 502 }));
    expect(await screen.findByRole("alert")).toHaveTextContent("boom");
  });
});
