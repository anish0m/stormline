import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Modal } from "./Modal";

describe("Modal", () => {
  it("shows its title and content only while open", () => {
    const { rerender } = render(
      <Modal open={false} title="Guide" onClose={() => {}}>
        <p>Body</p>
      </Modal>,
    );
    expect(screen.queryByText("Body")).toBeNull();
    rerender(
      <Modal open title="Guide" onClose={() => {}}>
        <p>Body</p>
      </Modal>,
    );
    expect(screen.getByRole("dialog", { name: "Guide" })).toHaveTextContent("Body");
  });

  it("closes through onClose from the × button", async () => {
    const onClose = vi.fn();
    render(
      <Modal open title="Guide" onClose={onClose}>
        <p>Body</p>
      </Modal>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledOnce();
  });
});
