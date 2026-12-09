import { useId } from "react";
import { HEAT_VARIABLES, VARIABLE_NAME, type HeatVariable } from "../../lib/heatmap";

interface HeatmapControlsProps {
  visible: boolean;
  onVisibleChange: (visible: boolean) => void;
  variable: HeatVariable;
  onVariableChange: (variable: HeatVariable) => void;
}

/** ui-template "Weather overlay" switch, plus N-4: which layer the overlay shows (FR-8.3). */
export function HeatmapControls({
  visible,
  onVisibleChange,
  variable,
  onVariableChange,
}: HeatmapControlsProps) {
  const group = useId();
  return (
    <div className="heat-controls">
      <label className="overlay-toggle">
        <input
          type="checkbox"
          checked={visible}
          onChange={(e) => onVisibleChange(e.target.checked)}
        />{" "}
        Weather overlay
      </label>
      <fieldset className="heat-variable" disabled={!visible}>
        <legend className="sr-only">Overlay shows</legend>
        {HEAT_VARIABLES.map((v) => (
          <label key={v}>
            <input
              type="radio"
              name={group}
              value={v}
              checked={variable === v}
              onChange={() => onVariableChange(v)}
            />
            <span>{VARIABLE_NAME[v]}</span>
          </label>
        ))}
      </fieldset>
    </div>
  );
}
