import { useId, useState, type KeyboardEvent } from "react";
import type { Place } from "../../lib/api";
import { useGeocode } from "./useGeocode";

interface PlaceInputProps {
  id: string;
  label: string;
  placeholder: string;
  value: Place | null;
  onChange: (place: Place | null) => void;
  error?: string;
}

/** Accessible combobox: type a US place, pick one of up to 5 suggestions (WAI-ARIA 1.2). */
export function PlaceInput({ id, label, placeholder, value, onChange, error }: PlaceInputProps) {
  const listId = useId();
  const errorId = useId();
  const [text, setText] = useState(value?.label ?? "");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [syncedLabel, setSyncedLabel] = useState(value?.label);
  const query = value && text === value.label ? "" : text; // no search once a place is picked
  const { results, loading, error: searchError } = useGeocode(query);
  const expanded = open && results.length > 0;

  // Edit trip or a reset changes the place from outside: show its label
  if (value?.label !== syncedLabel) {
    setSyncedLabel(value?.label);
    setText(value?.label ?? "");
  }

  function choose(place: Place) {
    setText(place.label);
    setSyncedLabel(place.label);
    setOpen(false);
    setActive(-1);
    onChange(place);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" && results.length > 0) {
      event.preventDefault();
      setOpen(true);
      setActive((i) => (i + 1) % results.length);
    } else if (event.key === "ArrowUp" && results.length > 0) {
      event.preventDefault();
      setOpen(true);
      setActive((i) => (i <= 0 ? results.length - 1 : i - 1));
    } else if (event.key === "Enter" && expanded && active >= 0) {
      event.preventDefault();
      choose(results[active]);
    } else if (event.key === "Escape") {
      setOpen(false);
    }
  }

  const message = error ?? searchError;
  return (
    <div className="field place-field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        role="combobox"
        autoComplete="off"
        placeholder={placeholder}
        value={text}
        aria-expanded={expanded}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={expanded && active >= 0 ? `${listId}-${active}` : undefined}
        aria-invalid={message ? true : undefined}
        aria-describedby={message ? errorId : undefined}
        onChange={(event) => {
          setText(event.target.value);
          setOpen(true);
          setActive(-1);
          if (value) {
            setSyncedLabel(undefined); // the user is editing, not an outside change
            onChange(null);
          }
        }}
        onKeyDown={onKeyDown}
        onBlur={() => setOpen(false)}
      />
      <ul id={listId} role="listbox" aria-label={`${label} suggestions`} hidden={!expanded}>
        {results.map((place, i) => (
          <li
            key={`${place.lat},${place.lon}`}
            id={`${listId}-${i}`}
            role="option"
            aria-selected={i === active}
            onMouseDown={(event) => event.preventDefault()} // keep focus in the input
            onClick={() => choose(place)}
          >
            {place.label}
          </li>
        ))}
      </ul>
      {loading && <small aria-live="polite">Searching…</small>}
      {message && (
        <small id={errorId} className="field-error" role="alert">
          {message}
        </small>
      )}
    </div>
  );
}
