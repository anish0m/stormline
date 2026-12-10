// Typed client for the Stormline API. Every non-2xx body is {code, message, detail?} (SRS 3.3.2).

export const API_BASE_URL: string =
  import.meta.env.VITE_API_BASE_URL ?? "http://localhost:8000/api";

export interface Place {
  label: string;
  lat: number;
  lon: number;
}

export type IntervalMi = 10 | 25 | 50;

export interface TripRequest {
  origin: Place;
  destination: Place;
  departure_at: string; // ISO 8601 with a UTC offset
  load_lb: number;
  interval_mi: IntervalMi;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

const NETWORK_MESSAGE = "Can't reach the Stormline server. Check your connection and try again.";

/** fetch JSON from the API; throws ApiError with a message the UI can show as is. */
export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", ...init?.headers },
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiError(0, "network_error", NETWORK_MESSAGE);
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const { code = "error", message = `Request failed (${response.status})` } = (body ?? {}) as {
      code?: string;
      message?: string;
    };
    throw new ApiError(response.status, code, message);
  }
  return body as T;
}

/** GET /api/geocode?q= → up to 5 contiguous-US suggestions (IR-API-3). */
export async function geocode(query: string, signal?: AbortSignal): Promise<Place[]> {
  const { results } = await request<{ results: Place[] }>(
    `/geocode?q=${encodeURIComponent(query)}`,
    { signal },
  );
  return results;
}

// --- POST /api/trips/plan (SRS 3.3.2) ---

export type RiskLevel = "LOW" | "MODERATE" | "HIGH" | "SEVERE" | "NO_TRAVEL";

export interface Checkpoint {
  idx: number;
  mile: number;
  lat: number;
  lon: number;
  segment_mi: number;
  eta: string;
  forecast_hour: string;
  wind_mph: number | null;
  gust_mph: number | null;
  rain_in_hr: number | null;
  snow_in_hr: number | null;
  risk: RiskLevel | null; // null = no forecast for that hour
  reasons: string[];
}

export interface RouteSummary {
  no_travel_mi: number;
  severe_mi: number;
  high_mi: number;
  avg_risk: number | null;
  unknown_mi: number;
  worst: RiskLevel | null;
}

export interface PlannedRoute {
  label: string;
  synthetic: boolean;
  eligible: boolean;
  rank: number;
  geometry: { type: "LineString"; coordinates: [number, number][] }; // [lon, lat]
  cum_s: number[];
  distance_mi: number;
  duration_s: number;
  arrival_at: string;
  summary: RouteSummary;
  checkpoints: Checkpoint[];
}

export interface TripPlan {
  plan_id: string;
  status: "ok" | "no_safe_route";
  recommended: string | null;
  explanation: string;
  routes: PlannedRoute[];
  heatmap: { id: string; status: "pending" };
}

export function planTrip(trip: TripRequest, signal?: AbortSignal): Promise<TripPlan> {
  return request<TripPlan>("/trips/plan", { method: "POST", body: JSON.stringify(trip), signal });
}
