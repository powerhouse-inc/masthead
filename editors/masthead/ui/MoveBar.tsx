/** While something is being moved: where it would go, and what comes of it. */
import { useEffect, useRef } from "react";
import type { Held, Mover, MoveRules } from "../lib/moving.js";

export function MoveBar({
  held: { id, how, aim, pointed, news },
  mover,
  rules,
  keys,
  hint,
}: {
  held: Held;
  mover: Mover;
  rules: MoveRules;
  keys: string;
  hint: string;
}) {
  const target = aim === null ? null : rules.target(id, aim);
  const under =
    pointed === null || pointed === aim ? null : rules.target(id, pointed);
  const isChoosing = how === "choose";
  const aside = isChoosing ? rules.aside?.(id) : null;
  const drop = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (isChoosing) drop.current?.focus({ preventScroll: true });
  }, [isChoosing, id]);

  return (
    // The screen reader leaves the arrow keys to us in here, and says each step.
    <div
      role={isChoosing ? "application" : undefined}
      aria-label={`Moving “${rules.nameOf(id)}”`}
      aria-hidden={isChoosing ? undefined : true}
      className="mh-movebar"
      data-how={how}
    >
      <div className="mh-movebar-text">
        <p className="mh-hl" dir="auto">
          {rules.nameOf(id)}
        </p>
        {news && <p className="mh-movebar-news">{news}</p>}
        {target ? (
          <p>
            <b>{target.place}.</b> {target.why ?? target.says}
          </p>
        ) : (
          <p>{hint}</p>
        )}
        {isChoosing &&
          (under ? (
            // Whoever hears the page uses no pointer.
            <p aria-hidden="true">
              {under.why === null && "Click: "}
              <b>{under.place}.</b> {under.why ?? under.says}
            </p>
          ) : (
            <p className="mh-movebar-keys">{keys}</p>
          ))}
      </div>
      {isChoosing && (
        <div className="mh-movebar-buttons">
          <button
            ref={drop}
            type="button"
            className="mh-btn"
            data-main
            aria-disabled={target?.why ? true : undefined}
            onClick={() => void mover.drop()}
          >
            Drop it
          </button>
          {aside && (
            <button
              type="button"
              className="mh-btn"
              onClick={() => void mover.drop(aside.key)}
            >
              {aside.label}
            </button>
          )}
          <button type="button" className="mh-btn" onClick={mover.cancel}>
            Cancel
          </button>
        </div>
      )}
    </div>
  );
}
