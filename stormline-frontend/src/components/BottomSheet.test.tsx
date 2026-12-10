import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { BottomSheet } from "./BottomSheet";

describe("BottomSheet", () => {
  it("toggles open with its title bar", async () => {
    const user = userEvent.setup();
    render(
      <BottomSheet title="Compare routes">
        <p>body</p>
      </BottomSheet>,
    );
    const sheet = screen.getByRole("complementary", { name: "Compare routes" });
    // the handle only shows on phones; jsdom is a wide screen, so it is hidden here
    const handle = screen.getByRole("button", { hidden: true });
    expect(handle).not.toBeVisible();
    expect(sheet).toHaveAttribute("data-open", "false");
    expect(handle).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("body")).toBeInTheDocument();

    await user.click(handle);
    expect(sheet).toHaveAttribute("data-open", "true");
    expect(handle).toHaveAttribute("aria-expanded", "true");

    await user.click(handle);
    expect(sheet).toHaveAttribute("data-open", "false");
  });

  it("can start open", () => {
    render(
      <BottomSheet title="T" defaultOpen>
        x
      </BottomSheet>,
    );
    expect(screen.getByRole("button", { hidden: true })).toHaveAttribute("aria-expanded", "true");
  });
});
