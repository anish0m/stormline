import { useId, useState, type ReactNode } from "react";
import "./BottomSheet.css";

interface BottomSheetProps {
  title: string;
  children: ReactNode;
  defaultOpen?: boolean;
}

/**
 * N-7: a side panel on wide screens; on phones (≤ 900 px) a sheet docked to the bottom
 * that shows its title bar and expands over the map when tapped.
 */
export function BottomSheet({ title, children, defaultOpen = false }: BottomSheetProps) {
  const [open, setOpen] = useState(defaultOpen);
  const bodyId = useId();
  return (
    <aside className="sheet" data-open={open} aria-label={title}>
      <button
        type="button"
        className="sheet-handle"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="sheet-grip" aria-hidden="true" />
        <span className="sheet-title">{title}</span>
      </button>
      <div id={bodyId} className="sheet-body">
        {children}
      </div>
    </aside>
  );
}
