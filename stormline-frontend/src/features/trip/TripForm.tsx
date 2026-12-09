import { useState, type FormEvent } from "react";
import type { IntervalMi, TripRequest } from "../../lib/api";
import { PlaceInput } from "./PlaceInput";
import { PRESETS } from "./presets";
import {
  INTERVALS,
  MAX_LOAD_LB,
  emptyDraft,
  localParts,
  toRequest,
  validate,
  type DraftErrors,
  type TripDraft,
} from "./tripForm";

interface TripFormProps {
  initial?: TripDraft;
  busy?: boolean;
  serverError?: string | null;
  submitLabel?: string;
  onSubmit: (request: TripRequest, draft: TripDraft) => void;
}

/** Trip details form from ui-template/trip-planner.html; errors show after the first submit. */
export function TripForm({
  initial,
  busy = false,
  serverError = null,
  submitLabel = "Generate routes →",
  onSubmit,
}: TripFormProps) {
  const [draft, setDraft] = useState<TripDraft>(() => initial ?? emptyDraft(new Date()));
  const [errors, setErrors] = useState<DraftErrors>({});
  const [submitted, setSubmitted] = useState(false);
  const today = localParts(new Date()).date;

  function update(patch: Partial<TripDraft>) {
    const next = { ...draft, ...patch };
    setDraft(next);
    if (submitted) setErrors(validate(next, new Date()));
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const found = validate(draft, new Date());
    setSubmitted(true);
    setErrors(found);
    if (Object.keys(found).length === 0) onSubmit(toRequest(draft), draft);
  }

  return (
    <form noValidate onSubmit={handleSubmit} aria-busy={busy}>
      <div className="presets" role="group" aria-label="Example trips">
        <span>Try an example:</span>
        {PRESETS.map((preset) => (
          <button
            key={preset.name}
            type="button"
            className="preset"
            onClick={() =>
              update({
                origin: preset.origin,
                destination: preset.destination,
                load: preset.load,
              })
            }
          >
            {preset.name}
          </button>
        ))}
      </div>
      <PlaceInput
        id="origin"
        label="Origin"
        placeholder="e.g. Chicago, IL"
        value={draft.origin}
        onChange={(origin) => update({ origin })}
        error={errors.origin}
      />
      <PlaceInput
        id="destination"
        label="Destination"
        placeholder="e.g. Detroit, MI"
        value={draft.destination}
        onChange={(destination) => update({ destination })}
        error={errors.destination}
      />
      <div className="grid">
        <div className="field">
          <label htmlFor="date">Departure date</label>
          <input
            id="date"
            type="date"
            min={today}
            value={draft.date}
            aria-invalid={errors.departure ? true : undefined}
            aria-describedby={errors.departure ? "departure-error" : undefined}
            onChange={(event) => update({ date: event.target.value })}
          />
        </div>
        <div className="field">
          <label htmlFor="time">Departure time (local)</label>
          <input
            id="time"
            type="time"
            value={draft.time}
            aria-invalid={errors.departure ? true : undefined}
            aria-describedby={errors.departure ? "departure-error" : undefined}
            onChange={(event) => update({ time: event.target.value })}
          />
        </div>
      </div>
      {errors.departure && (
        <small id="departure-error" className="field-error" role="alert">
          {errors.departure}
        </small>
      )}
      <div className="field">
        <label htmlFor="weight">Load weight (lb)</label>
        <input
          id="weight"
          type="number"
          inputMode="numeric"
          min={0}
          max={MAX_LOAD_LB}
          step={1}
          placeholder="35000"
          value={draft.load}
          aria-invalid={errors.load ? true : undefined}
          aria-describedby={errors.load ? "load-error" : undefined}
          onChange={(event) => update({ load: event.target.value })}
        />
        {errors.load && (
          <small id="load-error" className="field-error" role="alert">
            {errors.load}
          </small>
        )}
      </div>
      <div className="field">
        <label htmlFor="interval">Weather sampling interval</label>
        <select
          id="interval"
          value={draft.interval}
          aria-describedby="interval-hint"
          onChange={(event) => update({ interval: Number(event.target.value) as IntervalMi })}
        >
          {INTERVALS.map((mi) => (
            <option key={mi} value={mi}>
              {mi}
            </option>
          ))}
        </select>
        <small id="interval-hint">Distance between weather checkpoints, in miles.</small>
      </div>
      {serverError && (
        <p className="notice" role="alert">
          {serverError}
        </p>
      )}
      <button type="submit" disabled={busy}>
        {busy ? "Planning routes…" : submitLabel}
      </button>
    </form>
  );
}
