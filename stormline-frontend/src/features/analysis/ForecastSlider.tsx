import { useEffect, useState } from "react";

interface ForecastSliderProps {
  /** forecast hours in the heatmap (49 = 0–48 h) */
  hours: number;
  /** ISO time of hour 0 */
  start: string;
  hour: number;
  onHourChange: (hour: number) => void;
}

/** Playback speed: 2 frames per second (FR-8.4) */
export const PLAY_MS = 500;

/** The hour's time in the viewer's zone, e.g. "Wed 3:00 PM". */
function hourLabel(start: string, hour: number): string {
  return new Date(Date.parse(start) + hour * 3_600_000).toLocaleString([], {
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

/**
 * FR-8.4 / UC-4: 0–48 h forecast slider. The native range input already steps 1 h with the
 * arrow keys (SR-USE-2); play loops the hours at 2 fps.
 */
export function ForecastSlider({ hours, start, hour, onHourChange }: ForecastSliderProps) {
  const [playing, setPlaying] = useState(false);
  const last = Math.max(hours - 1, 0);

  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => onHourChange(hour >= last ? 0 : hour + 1), PLAY_MS);
    return () => clearTimeout(timer);
  }, [playing, hour, last, onHourChange]);

  const label = `${hourLabel(start, hour)} (+${hour} h)`;
  return (
    <div className="forecast-slider">
      <button
        type="button"
        className="play"
        aria-label={playing ? "Pause forecast" : "Play forecast"}
        aria-pressed={playing}
        onClick={() => setPlaying((p) => !p)}
      >
        {playing ? "❚❚" : "▶"}
      </button>
      <label>
        <span>Forecast hour</span>
        <input
          type="range"
          min={0}
          max={last}
          step={1}
          value={hour}
          aria-valuetext={label}
          onChange={(e) => onHourChange(Number(e.target.value))}
        />
      </label>
      <span className="hour-label">{label}</span>
    </div>
  );
}
