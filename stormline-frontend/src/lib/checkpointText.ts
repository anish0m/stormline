import type { Checkpoint, RiskLevel } from "./api";

export const RISK_NAME: Record<RiskLevel, string> = {
  LOW: "Low",
  MODERATE: "Moderate",
  HIGH: "High",
  SEVERE: "Severe",
  NO_TRAVEL: "No travel",
};

const ETA_FORMAT = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  hour: "numeric",
  minute: "2-digit",
});

/** ETA in the viewer's local time, e.g. "Wed 2:15 PM". */
export function formatEta(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "—" : ETA_FORMAT.format(date);
}

const num = (value: number | null, digits: number, unit: string) =>
  value === null ? "—" : `${value.toFixed(digits)} ${unit}`;

/**
 * Plain-text lines for a checkpoint tooltip (no HTML, so nothing to escape). The API's
 * reasons name the factors that set the level; at LOW they only repeat the weather lines.
 */
export function checkpointLines(label: string, cp: Checkpoint): string[] {
  const gust = cp.gust_mph === null ? "" : ` (gust ${cp.gust_mph.toFixed(0)})`;
  return [
    `Route ${label} · mile ${cp.mile.toFixed(1)}`,
    `ETA ${formatEta(cp.eta)}`,
    `Risk: ${cp.risk ? RISK_NAME[cp.risk] : "No forecast"}`,
    `Wind ${num(cp.wind_mph, 0, "mph")}${gust}`,
    `Rain ${num(cp.rain_in_hr, 2, "in/hr")} · Snow ${num(cp.snow_in_hr, 1, "in/hr")}`,
    ...(cp.risk && cp.risk !== "LOW" && cp.reasons.length
      ? [`Because: ${cp.reasons.join(", ")}`]
      : []),
  ];
}

/** The details modal's title for a checkpoint: "Route B · mile 50.0". */
export const checkpointTitle = (label: string, cp: Checkpoint) =>
  `Route ${label} · mile ${cp.mile.toFixed(1)}`;
