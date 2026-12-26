/**
 * The latest date on anything that the door has let in, for each publication.
 *
 * Whenever the reactor judges an action again, and in every other reactor that
 * gets it, the groups count as they were at the date on it. So the two must
 * never change places, or something that was let in is refused later:
 *
 * - What people send is dated after the last change of the groups. The door
 *   sees to that.
 * - A change of a group is dated after everything that the door has let in, by
 *   whomever: `afterAccepted`.
 *
 * It is in memory, like the locks, and only counts while those are held: the
 * door shares the publication's, and a change of a group has it alone.
 */
import { AHEAD_MS } from "./door-checks.js";
import type { Groups } from "./permissions/policy.js";

const KEY = Symbol.for("masthead.accepted");

interface Accepted {
  /** What was let in before a restart may be dated ahead. */
  before: number;
  /** By the id of the admins' group, since it is about the groups. */
  latest: Map<string, number>;
}

/** Kept on `globalThis`, like the locks. */
const holder = globalThis as { [KEY]?: Accepted };
const { before, latest } = (holder[KEY] ??= {
  before: Date.now() + AHEAD_MS,
  latest: new Map<string, number>(),
});

const latestOf = ({ admins }: Groups) => latest.get(admins) ?? before;

/** Notes the date of something before the reactor gets it. */
export function noteAccepted(groups: Groups, date: number): void {
  latest.set(groups.admins, Math.max(latestOf(groups), date));
}

/**
 * The first date after all of it, once the clock has got there: a change that
 * is dated ahead would make everybody wait. Only if the server's clock was put
 * back does it still lie ahead.
 */
export async function afterAccepted(groups: Groups): Promise<number> {
  const first = latestOf(groups) + 1;
  const left = Math.min(first - Date.now(), AHEAD_MS);
  if (left > 0) await new Promise((go) => setTimeout(go, left));
  return first;
}
