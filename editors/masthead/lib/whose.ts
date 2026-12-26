/**
 * What somebody has looked for is theirs. The next person at the same page
 * starts without it.
 */
import type { Place } from "./place.js";

let last: string | null = null;

/** Drops the filters from the address, if somebody else was here before. */
export function cameTo(personId: string) {
  if (last !== null && last !== personId) {
    const next = new URL(window.location.href);
    next.hash = next.hash.split("?")[0];
    window.history.replaceState(window.history.state, "", next);
  }
  last = personId;
}

/** Where to go on after a post, if it was this person who left from there. */
export const spotOf = <Spot extends { whose: string; search: string }>(
  left: Spot | null,
  { view, from, opener, search = "" }: Place,
  personId: string,
): Spot | null =>
  from === "post" &&
  opener === view &&
  left?.whose === personId &&
  left.search === search
    ? left
    : null;
