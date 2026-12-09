import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ForecastSlider, PLAY_MS } from "./ForecastSlider";

const START = "2026-12-09T14:00:00Z";

/** The slider with its hour held in state, like the page does */
function Harness({
  hours = 3,
  onHour = () => {},
}: {
  hours?: number;
  onHour?: (h: number) => void;
}) {
  const [hour, setHour] = useState(0);
  return (
    <ForecastSlider
      hours={hours}
      start={START}
      hour={hour}
      onHourChange={(h) => {
        setHour(h);
        onHour(h);
      }}
    />
  );
}

afterEach(() => vi.useRealTimers());

describe("ForecastSlider", () => {
  it("spans the forecast hours and labels the hour in local time", () => {
    render(<Harness hours={49} />);
    const slider = screen.getByRole("slider", { name: "Forecast hour" });
    expect(slider).toHaveAttribute("max", "48");
    expect(slider).toHaveAttribute("step", "1");
    const local = new Date(START).toLocaleString([], {
      weekday: "short",
      hour: "numeric",
      minute: "2-digit",
    });
    expect(screen.getByText(`${local} (+0 h)`)).toBeInTheDocument();
  });

  it("moves to the chosen hour", () => {
    const onHour = vi.fn();
    render(<Harness hours={49} onHour={onHour} />);
    fireEvent.change(screen.getByRole("slider"), { target: { value: "5" } });
    expect(onHour).toHaveBeenLastCalledWith(5);
    expect(screen.getByRole("slider")).toHaveAttribute(
      "aria-valuetext",
      expect.stringMatching(/\(\+5 h\)$/),
    );
  });

  it("plays at 2 fps, loops back to hour 0 and pauses", () => {
    vi.useFakeTimers();
    const onHour = vi.fn();
    render(<Harness hours={3} onHour={onHour} />);
    fireEvent.click(screen.getByRole("button", { name: "Play forecast" }));
    for (let i = 0; i < 3; i++) act(() => vi.advanceTimersByTime(PLAY_MS));
    expect(onHour.mock.calls.map(([h]) => h)).toEqual([1, 2, 0]);

    fireEvent.click(screen.getByRole("button", { name: "Pause forecast" }));
    act(() => vi.advanceTimersByTime(PLAY_MS * 4));
    expect(onHour).toHaveBeenCalledTimes(3);
  });
});
