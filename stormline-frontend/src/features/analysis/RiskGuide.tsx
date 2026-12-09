import type { RiskLevel } from "../../lib/api";
import { RISK_NAME } from "../../lib/checkpointText";

// The brief's thresholds as the backend applies them: each band includes its lower bound.
const ROWS: [RiskLevel, string, string, string][] = [
  ["LOW", "< 25", "< 0.10", "< 0.5"],
  ["MODERATE", "25 – < 35", "0.10 – < 0.25", "0.5 – < 1.0"],
  ["HIGH", "35 – < 45", "0.25 – < 0.50", "1.0 – < 2.0"],
  ["SEVERE", "45 – < 55", "0.50 – 1.00", "2.0 – 3.0"],
  ["NO_TRAVEL", "≥ 55", "> 1.00", "> 3.0"],
];

/** ui-template weather-risk-guide-modal content. */
export function RiskGuide() {
  return (
    <>
      <p className="muted">
        Each checkpoint takes the worst level among wind, rain and snow at its ETA.
      </p>
      <div className="guide-scroll">
        <table className="guide">
          <thead>
            <tr>
              <th scope="col">Risk</th>
              <th scope="col">Wind mph</th>
              <th scope="col">Rain in/hr</th>
              <th scope="col">Snow in/hr</th>
            </tr>
          </thead>
          <tbody>
            {ROWS.map(([level, wind, rain, snow]) => (
              <tr key={level} data-risk={level}>
                <th scope="row">{RISK_NAME[level]}</th>
                <td>{wind}</td>
                <td>{rain}</td>
                <td>{snow}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h3>Load restrictions (sustained wind)</h3>
      <ul className="guide-rules">
        <li>55 mph or more: No travel for any load.</li>
        <li>45 – &lt; 55 mph with a load over 30,000 lb: No travel.</li>
        <li>35 – &lt; 45 mph with a load over 40,000 lb: Severe.</li>
      </ul>
      <small className="muted">
        Gusts are shown for information only. Routes with any No travel miles or missing forecasts
        are never recommended.
      </small>
    </>
  );
}
