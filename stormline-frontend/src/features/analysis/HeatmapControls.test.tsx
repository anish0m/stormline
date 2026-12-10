import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { HeatmapControls } from "./HeatmapControls";

function setup(visible = true) {
  const onVisibleChange = vi.fn();
  const onVariableChange = vi.fn();
  render(
    <HeatmapControls
      visible={visible}
      onVisibleChange={onVisibleChange}
      variable="risk"
      onVariableChange={onVariableChange}
    />,
  );
  return { onVisibleChange, onVariableChange, user: userEvent.setup() };
}

describe("HeatmapControls", () => {
  it("turns the overlay off", async () => {
    const { onVisibleChange, user } = setup();
    const toggle = screen.getByRole("checkbox", { name: "Weather overlay" });
    expect(toggle).toBeChecked();
    await user.click(toggle);
    expect(onVisibleChange).toHaveBeenCalledWith(false);
  });

  it("switches the layer between risk, wind, rain and snow", async () => {
    const { onVariableChange, user } = setup();
    const group = screen.getByRole("group", { name: "Overlay shows" });
    expect(screen.getAllByRole("radio").map((r) => r.getAttribute("value"))).toEqual([
      "risk",
      "wind",
      "rain",
      "snow",
    ]);
    expect(screen.getByRole("radio", { name: "Risk" })).toBeChecked();
    await user.click(screen.getByRole("radio", { name: "Snow" }));
    expect(onVariableChange).toHaveBeenCalledWith("snow");
    expect(group).toBeEnabled();
  });

  it("disables the layer choice while the overlay is off", () => {
    setup(false);
    expect(screen.getByRole("group", { name: "Overlay shows" })).toBeDisabled();
  });
});
