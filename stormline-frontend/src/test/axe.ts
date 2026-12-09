import axe from "axe-core";
import { expect } from "vitest";

/** N-5: fail on any axe violation. jsdom cannot measure contrast, so that rule is checked in the browser. */
export async function expectAccessible(root: Element = document.body) {
  const { violations } = await axe.run(root, { rules: { "color-contrast": { enabled: false } } });
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(" | ")}`)).toEqual([]);
}
