import { type ReactNode, useId, useRef } from "react";
import { ActionIcon } from "./ActionIcon";

export function SongActions({ actions }: { actions: (close: () => void) => ReactNode }) {
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  const fallback = useRef<HTMLDetailsElement>(null);
  const close = () => {
    panel.current?.hidePopover();
    if (fallback.current) fallback.current.open = false;
  };
  const icon = <ActionIcon name="more" />;
  const triggerClass = "song-page__btn song-page__btn--secondary song-page__btn--icon";
  return (
    <>
      <div className="song-page__secondary-actions">{actions(close)}</div>
      {"showPopover" in HTMLElement.prototype ? (
        <div className="song-page__mobile-actions">
          <button type="button" className={triggerClass} popoverTarget={id} aria-label="More song actions">
            {icon}
          </button>
          <div className="song-page__action-panel" id={id} ref={panel} popover="auto">
            {actions(close)}
          </div>
        </div>
      ) : (
        <details className="song-page__mobile-actions" ref={fallback}>
          <summary className={triggerClass} aria-label="More song actions">
            {icon}
          </summary>
          <div className="song-page__action-panel">{actions(close)}</div>
        </details>
      )}
    </>
  );
}
