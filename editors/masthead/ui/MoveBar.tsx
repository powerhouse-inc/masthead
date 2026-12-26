/** While something is being moved: where it would go, and what comes of it. */
import { useEffect, useRef } from "react";
import type { Held, Mover, MoveRules } from "../lib/moving.js";
import { MoveChoices, type MoveChoice } from "./MoveChoices.js";

export function MoveBar({
  held: { id, how, aim, pointed, news },
  mover,
  rules,
  keys,
  hint,
  places,
}: {
  held: Held;
  mover: Mover;
  rules: MoveRules;
  keys: string;
  hint: string;
  /** Listed here, if they aren't to be found on the screen. */
  places?: readonly MoveChoice[];
}) {
  const target = aim === null ? null : rules.target(id, aim);
  const under =
    pointed === null || pointed === aim ? null : rules.target(id, pointed);
  const isChoosing = how === "choose";
  const isListed = isChoosing && places !== undefined;
  const aside = isChoosing && !isListed ? rules.aside?.(id) : null;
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
      data-listed={isListed || undefined}
    >
      <div className="mh-movebar-text">
        <p className="mh-hl" dir="auto">
          {rules.nameOf(id)}
        </p>
        {news && <p className="mh-movebar-news">{news}</p>}
        {isListed ? null : target ? (
          <p>
            <b>{target.place}.</b> {target.why ?? target.says}
          </p>
        ) : (
          <p>{hint}</p>
        )}
        {isChoosing && (
          // As high as it can get, or the bar would grow under the pointer, and
          // take it off the place that it tells of.
          <div className="mh-movebar-more">
            {under ? (
              // Whoever hears the page uses no pointer.
              <p aria-hidden="true">
                {under.why === null && "Click: "}
                <b>{under.place}.</b> {under.why ?? under.says}
              </p>
            ) : (
              <p className="mh-movebar-keys">{keys}</p>
            )}
          </div>
        )}
      </div>
      {isListed && (
        <MoveChoices
          id={id}
          aim={aim}
          places={places}
          mover={mover}
          rules={rules}
        />
      )}
      {isChoosing && (
        <div className="mh-movebar-buttons">
          {!isListed && (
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
          )}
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
