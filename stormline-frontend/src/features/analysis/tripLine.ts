import type { TripDraft } from "../trip/tripForm";

const DEPARTS = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
});

/** "Departs Wed, 9 Dec, 2:00 PM · 45,000 lb · checkpoints every 25 mi · 3 routes" */
export function tripLine(draft: TripDraft, routeCount: number): string {
  const departs = new Date(`${draft.date}T${draft.time}`);
  const parts = [
    Number.isNaN(departs.getTime()) ? null : `Departs ${DEPARTS.format(departs)}`,
    `${Number(draft.load).toLocaleString("en-US")} lb`,
    `checkpoints every ${draft.interval} mi`,
    `${routeCount} ${routeCount === 1 ? "route" : "routes"}`,
  ];
  return parts.filter(Boolean).join(" · ");
}
