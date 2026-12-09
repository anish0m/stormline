import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ErrorBoundary } from "./ErrorBoundary";

function Broken(): never {
  throw new Error("no WebGL");
}

describe("ErrorBoundary", () => {
  it("shows its children when nothing fails", () => {
    render(
      <ErrorBoundary onBack={() => {}}>
        <p>map</p>
      </ErrorBoundary>,
    );
    expect(screen.getByText("map")).toBeInTheDocument();
  });

  it("replaces a crash with a message and a way back", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {}); // React logs the caught error
    const onBack = vi.fn();
    render(
      <ErrorBoundary onBack={onBack}>
        <Broken />
      </ErrorBoundary>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("could not be shown");
    await userEvent.click(screen.getByRole("button", { name: "Back to the trip planner" }));
    expect(onBack).toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});
