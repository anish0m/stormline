import { useEffect, useRef } from "react";
import type { Checkpoint } from "../../lib/api";
import { formatEta, RISK_NAME } from "../../lib/checkpointText";

interface CheckpointDetailsProps {
  label: string;
  checkpoint: Checkpoint;
  onClose: () => void;
}

const value = (v: number | null, digits: number, unit: string) =>
  v === null ? "—" : `${v.toFixed(digits)} ${unit}`;

/** ui-template checkpoint-details-panel: the weather a checkpoint gets at the truck's ETA. */
export function CheckpointDetails({ label, checkpoint: cp, onClose }: CheckpointDetailsProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), [label, cp.idx]);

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
    <section
      className="route-details checkpoint-details"
      data-risk={cp.risk ?? "NONE"}
      aria-labelledby="checkpoint-details-title"
    >
      <button
        type="button"
        className="close"
        aria-label="Close checkpoint details"
        onClick={onClose}
      >
        ×
      </button>
      <span className="tag">{cp.risk ? RISK_NAME[cp.risk] : "No forecast"}</span>
      <h3 id="checkpoint-details-title" ref={heading} tabIndex={-1}>
        Route {label} · mile {cp.mile.toFixed(1)}
      </h3>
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
    </section>
  );
}
