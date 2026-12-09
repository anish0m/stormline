import { useEffect, useState } from "react";
import { ApiError, geocode, type Place } from "../../lib/api";

export const MIN_QUERY = 3; // matches the API (3..120 characters after trimming)
export const DEBOUNCE_MS = 300;

export interface GeocodeState {
  results: Place[];
  loading: boolean;
  error: string | null;
}

const IDLE: GeocodeState = { results: [], loading: false, error: null };

/** Debounced place suggestions; a newer query cancels the older request. */
export function useGeocode(query: string): GeocodeState {
  const [state, setState] = useState<GeocodeState>(IDLE);
  const text = query.trim();
  const active = text.length >= MIN_QUERY;

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setState((s) => ({ ...s, loading: true, error: null }));
      geocode(text, controller.signal)
        .then((results) => setState({ results, loading: false, error: null }))
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;
          const message = error instanceof ApiError ? error.message : "Place search failed";
          setState({ results: [], loading: false, error: message });
        });
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [text, active]);

  return active ? state : IDLE;
}
