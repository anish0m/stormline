import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Place } from "../../lib/api";
import { DENVER, stubFetch } from "../../test/api";
import { PlaceInput } from "./PlaceInput";
import { DEBOUNCE_MS } from "./useGeocode";

const DENVER_2 = { label: "Denver City, TX, USA", lat: 32.96, lon: -102.83 };

function Host({ start = null }: { start?: Place | null }) {
  const [place, setPlace] = useState<Place | null>(start);
  return (
    <>
      <PlaceInput id="o" label="Origin" placeholder="" value={place} onChange={setPlace} />
      <output>{place?.label ?? "none"}</output>
      <button type="button" onClick={() => setPlace(DENVER_2)}>
        set from outside
      </button>
    </>
  );
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("PlaceInput", () => {
  it("waits for 3 characters and the debounce, then lists suggestions", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetch = stubFetch([200, { results: [DENVER, DENVER_2] }]);
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<Host />);

    await user.type(screen.getByRole("combobox"), "De");
    await act(() => vi.advanceTimersByTimeAsync(DEBOUNCE_MS));
    expect(fetch).not.toHaveBeenCalled();

    await user.type(screen.getByRole("combobox"), "n");
    await act(() => vi.advanceTimersByTimeAsync(DEBOUNCE_MS));
    expect(fetch).toHaveBeenCalledOnce();
    expect(await screen.findAllByRole("option")).toHaveLength(2);
    expect(screen.getByRole("combobox")).toHaveAttribute("aria-expanded", "true");
  });

  it("only searches for the latest text", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetch = stubFetch([200, { results: [DENVER] }]);
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<Host />);
    await user.type(screen.getByRole("combobox"), "Denver");
    await act(() => vi.advanceTimersByTimeAsync(DEBOUNCE_MS));
    expect(fetch).toHaveBeenCalledOnce();
    expect(String(fetch.mock.calls[0])).toContain("q=Denver");
  });

  it("picks with the keyboard and stops searching", async () => {
    const fetch = stubFetch([200, { results: [DENVER, DENVER_2] }]);
    const user = userEvent.setup();
    render(<Host />);
    const box = screen.getByRole("combobox");
    await user.type(box, "Den");
    await screen.findAllByRole("option");

    await user.keyboard("{ArrowDown}{ArrowDown}{ArrowUp}");
    expect(screen.getAllByRole("option")[0]).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{ArrowUp}");
    expect(screen.getAllByRole("option")[1]).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{Enter}");

    expect(screen.getByRole("status")).toHaveTextContent(DENVER_2.label);
    expect(box).toHaveValue(DENVER_2.label);
    expect(box).toHaveAttribute("aria-expanded", "false");
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("picks with a click and closes on Escape", async () => {
    stubFetch([200, { results: [DENVER] }], [200, { results: [DENVER] }]);
    const user = userEvent.setup();
    render(<Host />);
    const box = screen.getByRole("combobox");
    await user.type(box, "Den");
    await user.keyboard("{Escape}");
    expect(box).toHaveAttribute("aria-expanded", "false");
    await user.type(box, "v");
    await user.click(await screen.findByRole("option"));
    expect(screen.getByRole("status")).toHaveTextContent(DENVER.label);
  });

  it("clears the pick when the text is edited", async () => {
    stubFetch([200, { results: [] }]);
    const user = userEvent.setup();
    render(<Host start={DENVER} />);
    const box = screen.getByRole("combobox");
    expect(box).toHaveValue(DENVER.label);
    await user.type(box, "x");
    expect(box).toHaveValue(`${DENVER.label}x`);
    expect(screen.getByRole("status")).toHaveTextContent("none");
  });

  it("shows a place set from outside", async () => {
    const user = userEvent.setup();
    render(<Host />);
    await user.click(screen.getByRole("button", { name: "set from outside" }));
    expect(screen.getByRole("combobox")).toHaveValue(DENVER_2.label);
  });

  it("shows a search error", async () => {
    stubFetch([503, { code: "provider_busy", message: "Place search is busy" }]);
    const user = userEvent.setup();
    render(<Host />);
    await user.type(screen.getByRole("combobox"), "Den");
    expect(await screen.findByRole("alert")).toHaveTextContent("Place search is busy");
    expect(screen.getByRole("combobox")).toHaveAttribute("aria-invalid", "true");
  });

  it("shows a generic message for an unexpected search failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("not json{", { status: 200 })),
    );
    const user = userEvent.setup();
    render(<Host />);
    await user.type(screen.getByRole("combobox"), "Den");
    expect(await screen.findByRole("alert")).toHaveTextContent("Place search failed");
  });
});
