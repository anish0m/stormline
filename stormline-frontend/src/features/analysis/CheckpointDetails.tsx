import type { Checkpoint } from "../../lib/api";
import { formatEta, RISK_NAME } from "../../lib/checkpointText";

interface CheckpointDetailsProps {
  checkpoint: Checkpoint;
}

const value = (v: number | null, digits: number, unit: string) =>
  v === null ? "—" : `${v.toFixed(digits)} ${unit}`;

/**
 * ui-template checkpoint-details-panel, shown in a modal (title from checkpointTitle):
 * the weather a checkpoint gets at the truck's ETA.
 */
export function CheckpointDetails({ checkpoint: cp }: CheckpointDetailsProps) {
  const metrics: [string, string][] = [
    ["Wind", value(cp.wind_mph, 0, "mph")],
    ["Gust (info)", value(cp.gust_mph, 0, "mph")],
    ["Rain", value(cp.rain_in_hr, 2, "in/hr")],
    ["Snow", value(cp.snow_in_hr, 1, "in/hr")],
  ];
  const why = !cp.risk
    ? "No forecast for this hour, so this stretch is left out of the risk totals."
    : cp.risk === "LOW"
      ? "All weather is below the Moderate thresholds."
      : `Set by ${cp.reasons.join(", ")}.`;
  return (
    <div className="route-details checkpoint-details" data-risk={cp.risk ?? "NONE"}>
      <span className="tag">{cp.risk ? RISK_NAME[cp.risk] : "No forecast"}</span>
      <p>
        ETA {formatEta(cp.eta)} · forecast for {formatEta(cp.forecast_hour)}
      </p>
      <dl className="metrics">
        {metrics.map(([name, v]) => (
          <div key={name} className="metric">
            <dt>{name}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <p className="notice">{why}</p>
      <small>Covers {cp.segment_mi.toFixed(1)} mi of the route around this point.</small>
    </div>
  );
}
