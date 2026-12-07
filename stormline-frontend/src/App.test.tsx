import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import App from "./App";

describe("App", () => {
  it("renders the StormLine brand and heading", () => {
    render(<App />);

    expect(screen.getByLabelText("StormLine")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Weather-aware truck routing",
    );
  });
});
