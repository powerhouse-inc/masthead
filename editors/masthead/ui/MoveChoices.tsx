/**
 * The places as a list in the bar: one tap for each, with what it does or why it
 * isn't possible. For a screen whose places lie too far apart to tap them.
 */
import { useEffect, useRef, type ReactNode } from "react";
import type { Mover, MoveRules } from "../lib/moving.js";

export interface MoveChoice {
  /** Its key in the screen's `MoveRules`. */
  key: string;
  /** In front of its name. */
  mark?: ReactNode;
}

export function MoveChoices({
  id,
  aim,
  places,
  mover,
  rules,
}: {
  id: string;
  aim: string | null;
  places: readonly MoveChoice[];
  mover: Mover;
  rules: MoveRules;
}) {
  const list = useRef<HTMLUListElement>(null);
  // The focus goes along with the arrow keys.
  useEffect(() => {
    if (aim === null) return;
    list.current
      ?.querySelector<HTMLElement>(`[data-choice="${CSS.escape(aim)}"]`)
      ?.focus({ preventScroll: false });
  }, [aim]);
  return (
    <ul ref={list} className="mh-choices">
      {places.map(({ key, mark }) => {
        const target = rules.target(id, key);
        if (target === null) return null;
        const { place, verb, why, says, isHome } = target;
        const isShut = why !== null || isHome;
        return (
          <li key={key}>
            <button
              type="button"
              data-choice={key}
              aria-disabled={isShut || undefined}
              aria-current={isHome || undefined}
              onFocus={() => mover.aimAt(key)}
              onClick={() => {
                if (!isHome) void mover.drop(key);
              }}
            >
              <span aria-hidden="true">{mark}</span>
              <span>
                <b>{place}</b>
                {verb && <span className="mh-choice-verb">{verb}</span>}
                <small>{why ?? says}</small>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
