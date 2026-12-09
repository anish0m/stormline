import { describe, expect, it } from "vitest";
import { CHEYENNE, DENVER } from "../../test/api";
import {
  MSG_DEPARTURE,
  MSG_LOAD,
  MSG_PLACE,
  MSG_PLACES,
  emptyDraft,
  localParts,
  toRequest,
  validate,
  type TripDraft,
} from "./tripForm";

const NOW = new Date(2026, 11, 9, 10, 0); // local time
const at = (minutes: number) => localParts(new Date(NOW.getTime() + minutes * 60_000));
const valid: TripDraft = {
  ...emptyDraft(NOW),
  origin: DENVER,
  destination: CHEYENNE,
  load: "35000",
};

describe("validate", () => {
  it("accepts a complete trip", () => {
    expect(validate(valid, NOW)).toEqual({});
  });

  it("starts empty at the current local time with a 25 mi interval", () => {
    const draft = emptyDraft(NOW);
    expect(draft).toMatchObject({ date: "2026-12-09", time: "10:00", interval: 25, load: "" });
    expect(validate(draft, NOW)).toEqual({
      origin: MSG_PLACE,
      destination: MSG_PLACE,
      load: MSG_LOAD,
    });
  });

  it("rejects the same place twice", () => {
    expect(validate({ ...valid, destination: { ...DENVER, label: "x" } }, NOW)).toEqual({
      destination: MSG_PLACES,
    });
  });

  it.each([
    [-5, true],
    [-6, false],
    [48 * 60, true],
    [48 * 60 + 1, false],
  ])("departure %i min from now is valid: %s", (minutes, ok) => {
    const errors = validate({ ...valid, ...at(minutes) }, NOW);
    expect(errors.departure).toBe(ok ? undefined : MSG_DEPARTURE);
  });

  it("rejects a missing departure", () => {
    expect(validate({ ...valid, time: "" }, NOW).departure).toBe(MSG_DEPARTURE);
  });

  it.each([
    ["0", true],
    ["80000", true],
    ["80001", false],
    ["-1", false],
    ["1.5", false],
    ["", false],
    ["abc", false],
  ])("load %j is valid: %s", (load, ok) => {
    expect(validate({ ...valid, load }, NOW).load).toBe(ok ? undefined : MSG_LOAD);
  });
});

describe("toRequest", () => {
  it("sends the departure in UTC and the load as a number", () => {
    expect(toRequest({ ...valid, interval: 10 })).toEqual({
      origin: DENVER,
      destination: CHEYENNE,
      departure_at: NOW.toISOString(),
      load_lb: 35000,
      interval_mi: 10,
    });
  });

  it("refuses an incomplete draft", () => {
    expect(() => toRequest(emptyDraft(NOW))).toThrow("not valid");
  });
});
