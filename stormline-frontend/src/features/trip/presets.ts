import type { Place } from "../../lib/api";

// N-2: one-click example trips for demos (contiguous US, varied length and terrain).
export interface TripPreset {
  name: string;
  origin: Place;
  destination: Place;
  load: string;
}

export const PRESETS: readonly TripPreset[] = [
  {
    name: "Chicago → Detroit",
    origin: { label: "Chicago, IL, USA", lat: 41.879, lon: -87.6606 },
    destination: { label: "Detroit, MI, USA", lat: 42.3314, lon: -83.0458 },
    load: "20000",
  },
  {
    name: "Denver → Cheyenne",
    origin: { label: "Denver, CO, USA", lat: 39.7392, lon: -104.9903 },
    destination: { label: "Cheyenne, WY, USA", lat: 41.14, lon: -104.8202 },
    load: "45000",
  },
  {
    name: "Dallas → Oklahoma City",
    origin: { label: "Dallas, TX, USA", lat: 32.7767, lon: -96.797 },
    destination: { label: "Oklahoma City, OK, USA", lat: 35.4676, lon: -97.5164 },
    load: "35000",
  },
];
