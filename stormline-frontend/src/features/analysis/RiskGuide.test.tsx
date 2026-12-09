import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { RiskGuide } from "./RiskGuide";

describe("RiskGuide", () => {
  it("lists every level with its thresholds and the load rules", () => {
    render(<RiskGuide />);
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows.map((r) => within(r).getByRole("rowheader").textContent)).toEqual([
      "Low",
      "Moderate",
      "High",
      "Severe",
      "No travel",
    ]);
    expect(rows[4]).toHaveTextContent("≥ 55> 1.00> 3.0");
    expect(screen.getByText(/over 30,000 lb: No travel/)).toBeInTheDocument();
  });
});
