import { useRef, useState } from "react";
import { ApiError, planTrip, type TripPlan, type TripRequest } from "../../lib/api";
import { TripForm } from "./TripForm";
import type { TripDraft } from "./tripForm";
import "./TripPlannerPage.css";

interface TripPlannerPageProps {
  initial?: TripDraft;
  onPlanned: (plan: TripPlan, draft: TripDraft) => void;
}

/** Step 01: hero + trip form (ui-template/trip-planner.html). */
export function TripPlannerPage({ initial, onPlanned }: TripPlannerPageProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef<AbortController | null>(null);

  async function submit(request: TripRequest, draft: TripDraft) {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError(null);
    try {
      onPlanned(await planTrip(request, controller.signal), draft);
    } catch (caught) {
      if (controller.signal.aborted) return;
      setError(caught instanceof ApiError ? caught.message : "Route planning failed");
    } finally {
      if (pending.current === controller) setBusy(false);
    }
  }

  return (
    <main className="planner">
      <div className="planner-shell">
        <section className="intro">
          <div className="brand planner-brand" aria-label="StormLine">
            Storm<span>Line</span>
          </div>
          <h1>
            Safer journeys.
            <br />
            <em>Smarter routes.</em>
          </h1>
          <p>Compare weather exposure and travel time before you hit the road.</p>
          <HeroMap />
          <div className="journey-steps">
            <span>
              <b>01</b> Plan
            </span>
            <span>
              <b>02</b> Compare
            </span>
            <span>
              <b>03</b> Choose
            </span>
          </div>
        </section>
        <section className="trip-form" aria-labelledby="trip-form-title">
          <div className="form-step">
            STEP 01 / 02 <span>TRIP DETAILS</span>
          </div>
          <h2 id="trip-form-title">Plan your journey</h2>
          <p className="muted">Enter your truck and departure details.</p>
          <TripForm initial={initial} busy={busy} serverError={error} onSubmit={submit} />
        </section>
      </div>
    </main>
  );
}

/** Decorative route preview from the template. */
function HeroMap() {
  return (
    <div className="hero-map" aria-hidden="true">
      <svg viewBox="0 0 480 245">
        <defs>
          <pattern id="g" width="32" height="32" patternUnits="userSpaceOnUse">
            <path d="M32 0H0V32" fill="none" stroke="#ffffff12" />
          </pattern>
          <radialGradient id="glow">
            <stop stopColor="#3dd9cc" stopOpacity=".35" />
            <stop offset="1" stopColor="#3dd9cc" stopOpacity="0" />
          </radialGradient>
        </defs>
        <rect width="480" height="245" fill="url(#g)" />
        <ellipse cx="245" cy="110" rx="180" ry="100" fill="url(#glow)" />
        <g fill="none" stroke="#ffffff20" strokeWidth="2">
          <path d="M0 60L480 130M0 190L480 40M90 0L130 245M320 0L280 245M410 0L390 245" />
        </g>
        <path
          d="M55 190Q170 10 420 52"
          fill="none"
          stroke="#e6a34a"
          strokeWidth="3"
          strokeDasharray="6 8"
        />
        <path
          d="M55 190L155 155 230 90 320 105 420 52"
          fill="none"
          stroke="#3dd9cc"
          strokeWidth="5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <g fill="#17334a" stroke="#3dd9cc" strokeWidth="3">
          <circle cx="55" cy="190" r="9" />
          <circle cx="155" cy="155" r="6" />
          <circle cx="230" cy="90" r="6" />
          <circle cx="320" cy="105" r="6" />
          <circle cx="420" cy="52" r="9" />
        </g>
        <g fill="#c9e8e8" fontSize="11" fontFamily="system-ui">
          <text x="40" y="215">
            ORIGIN
          </text>
          <text x="370" y="32">
            DESTINATION
          </text>
        </g>
      </svg>
      <div className="map-label">
        <i /> Weather-aware route preview
      </div>
    </div>
  );
}
