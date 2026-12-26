/** What `problems` has found, put where a person can do something about it. */
import {
  problems,
  type Problem,
  type ProblemCode,
} from "../../../../lib/compose.js";
import { channelStateIn } from "../../lib/channel-state.js";
import type { PostState } from "../../lib/newsroom.js";
import type { Room } from "../../lib/room.js";

/** The part of the screen that a problem is shown at. */
export type Spot = "place" | "title" | "text" | "summary" | "tags" | "media";

const SPOTS: Record<ProblemCode, Spot> = {
  "no-destination": "place",
  "channel-gone": "place",
  "channel-off": "place",
  "channel-disconnected": "place",
  "role-not-offered": "place",
  "main-without-link": "place",
  "no-text": "text",
  "title-missing": "title",
  "title-too-long": "title",
  "title-cut": "title",
  "title-signs": "title",
  "summary-too-long": "summary",
  "summary-cut": "summary",
  "tags-left-out": "tags",
  "tags-shortened": "tags",
  "too-long": "text",
  "link-missing": "text",
  "link-not-filled": "text",
  "link-not-clickable": "text",
  "image-address": "text",
  "image-copied": "text",
  "image-not-copied": "text",
  "image-left-out": "text",
  "media-missing": "media",
  "media-type": "media",
  "media-size": "media",
  "media-shape": "media",
  "media-length": "media",
  "alt-missing": "media",
  "alt-too-long": "media",
  "cover-left-out": "media",
};

export const spotOf = ({ code }: Pick<Problem, "code">): Spot => SPOTS[code];

const stopsFirst = (found: Problem[]) =>
  found.toSorted(
    (one, other) =>
      Number(one.level === "note") - Number(other.level === "note"),
  );

export const allProblems = (state: PostState, room: Room): Problem[] =>
  problems(state, room.moduleOf, channelStateIn(room));

/** Those of one place, which is quick enough to ask for with every key. */
export const problemsAt = (
  state: PostState,
  channelId: string,
  room: Room,
): Problem[] =>
  stopsFirst(problems(state, room.moduleOf, channelStateIn(room), channelId));

/** A post with a main place needs an address before anybody reviews it. */
export const lacksAddress = ({ destinations, slug }: PostState): boolean =>
  !slug && destinations.some(({ role }) => role === "MAIN");

/** Each sentence once, with the places it is about, stops before notes. */
export function grouped(
  found: readonly Problem[],
): (Problem & { channelIds: string[] })[] {
  const byMessage = new Map<string, Problem & { channelIds: string[] }>();
  for (const problem of stopsFirst([...found])) {
    const { message, channelId } = problem;
    const same = byMessage.get(message);
    const ids = channelId === null ? [] : [channelId];
    if (same) same.channelIds.push(...ids);
    else byMessage.set(message, { ...problem, channelIds: ids });
  }
  return [...byMessage.values()];
}
