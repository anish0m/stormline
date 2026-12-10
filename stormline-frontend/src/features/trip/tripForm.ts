import type { IntervalMi, Place, TripRequest } from "../../lib/api";

// Same limits and messages as the API (SR-IN-1..5), so the user sees one wording.
export const MAX_LOAD_LB = 80_000;
export const INTERVALS: readonly IntervalMi[] = [10, 25, 50];
const EARLIEST_MS = 5 * 60_000;
const LATEST_MS = 48 * 3_600_000;

export const MSG_PLACE = "Choose a place from the suggestions";
export const MSG_PLACES = "Choose two different US locations";
export const MSG_DEPARTURE = "Departure must be within the next 48 hours";
export const MSG_LOAD = "Load must be 0–80,000 lb (federal gross limit)";

export interface TripDraft {
  origin: Place | null;
  destination: Place | null;
  date: string; // yyyy-mm-dd, local
  time: string; // hh:mm, local
  load: string;
  interval: IntervalMi;
}

export type DraftErrors = Partial<Record<"origin" | "destination" | "departure" | "load", string>>;

/** "yyyy-mm-dd" and "hh:mm" of a moment in the browser's time zone. */
export function localParts(at: Date): { date: string; time: string } {
  const local = new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString();
  return { date: local.slice(0, 10), time: local.slice(11, 16) };
}

export function emptyDraft(now: Date): TripDraft {
  return { origin: null, destination: null, ...localParts(now), load: "", interval: 25 };
}

/** Departure as a Date from the local date and time fields (null when incomplete). */
export function departureOf(draft: TripDraft): Date | null {
  if (!draft.date || !draft.time) return null;
  const at = new Date(`${draft.date}T${draft.time}`);
  return Number.isNaN(at.getTime()) ? null : at;
}

export function validate(draft: TripDraft, now: Date): DraftErrors {
  const errors: DraftErrors = {};
  if (!draft.origin) errors.origin = MSG_PLACE;
  if (!draft.destination) errors.destination = MSG_PLACE;
  else if (
    draft.origin &&
    draft.origin.lat === draft.destination.lat &&
    draft.origin.lon === draft.destination.lon
  )
    errors.destination = MSG_PLACES;

  const at = departureOf(draft);
  const offset = at ? at.getTime() - now.getTime() : NaN;
  if (!(offset >= -EARLIEST_MS && offset <= LATEST_MS)) errors.departure = MSG_DEPARTURE;

  const load = Number(draft.load);
  if (draft.load.trim() === "" || !Number.isInteger(load) || load < 0 || load > MAX_LOAD_LB)
    errors.load = MSG_LOAD;
  return errors;
}

/** The API request for a valid draft (call validate first). */
export function toRequest(draft: TripDraft): TripRequest {
  const at = departureOf(draft);
  if (!draft.origin || !draft.destination || !at) throw new Error("Draft is not valid");
  return {
    origin: draft.origin,
    destination: draft.destination,
    departure_at: at.toISOString(),
    load_lb: Number(draft.load),
    interval_mi: draft.interval,
  };
}
