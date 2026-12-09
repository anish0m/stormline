import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import App from "./App";

describe("App", () => {
  it("opens on the trip planner", () => {
    render(<App />);

    expect(screen.getByLabelText("StormLine")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("Plan your journey");
    expect(screen.getByRole("button", { name: "Generate routes →" })).toBeEnabled();
  });
});
