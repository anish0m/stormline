import { screen } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { CHEYENNE, DENVER } from "./api";

/** Types into a place field and picks the suggestion, as a user does (needs stubApi). */
async function pick(user: UserEvent, field: string, text: string, label: string) {
  await user.type(screen.getByRole("combobox", { name: field }), text);
  // the search waits for the debounce; the first test in a file also pays for warm-up
  await user.click(await screen.findByRole("option", { name: label }, { timeout: 3000 }));
}

/** Fills the planner with Denver → Cheyenne and a 45,000 lb load. */
export async function fillTrip(user: UserEvent) {
  await pick(user, "Origin", "Denver", DENVER.label);
  await pick(user, "Destination", "Cheyenne", CHEYENNE.label);
  await user.type(screen.getByLabelText("Load weight (lb)"), "45000");
}
