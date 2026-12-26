/** Combinations of places that are kept, and what to call one that isn't yet. */
import type { PublicationState } from "./newsroom.js";
import { mainIn, type PlaceChoice, type PlaceRole } from "./picking.js";
import { stateFor } from "./blank-post.js";
import { channelTrouble, whyStuck } from "./places.js";
import type { Room } from "./room.js";
import { joined } from "./time.js";

type Places = readonly PlaceChoice[];
export type Preset = PublicationState["presets"][number];

const keyOf = ({ channelId, role, delayMinutes }: PlaceChoice) =>
  `${channelId} ${role} ${delayMinutes}`;

export function samePlaces(one: Places, other: Places): boolean {
  const [a, b] = [one, other].map((places) => places.map(keyOf).toSorted());
  return a.length === b.length && a.every((key, index) => key === b[index]);
}

/** The preset that this combination is, if there is one. */
export const presetIn = (
  places: Places,
  { publication }: Room,
): Preset | null =>
  publication.presets.find(({ destinations }) =>
    samePlaces(destinations, places),
  ) ?? null;

/** Why a combination can't be used at all now, or null if it can. */
export function whyUnusable(places: Places, room: Room): string | null {
  const main = mainIn(places);
  if (main) return channelTrouble(main.channelId, room);
  const troubles = places.map(({ channelId }) =>
    channelTrouble(channelId, room),
  );
  return troubles.includes(null) ? null : (troubles.at(0) ?? "It has no place");
}

/** Why nobody can start a post with this combination, or null. */
export function whyNoStart(places: Places, room: Room): string | null {
  if (places.length === 0) return "Choose at least one place first.";
  if (whyUnusable(places, room) === null) return null;
  const main = mainIn(places);
  return main
    ? `${whyStuck(stateFor(places), main.channelId, room)} Choose another main place first.`
    : "None of these places can get it now. Choose another one first.";
}

/** `Blog, teasers on X and Discord`. */
export function nameFor(places: Places, room: Room): string {
  const named = (role: PlaceRole) =>
    places
      .filter((one) => one.role === role)
      .map(({ channelId }) => room.channelName(channelId));
  const some = (role: PlaceRole, noun: string, nouns: string) => {
    const names = named(role);
    if (names.length === 0) return [];
    return [`${names.length > 1 ? nouns : noun} on ${joined(names)}`];
  };
  const alone = joined(named("POST"));
  if (!mainIn(places)) return alone;
  return [
    ...named("MAIN"),
    ...some("TEASER", "teaser", "teasers"),
    ...some("COPY", "copy", "copies"),
    ...(alone === "" ? [] : [`a post of its own on ${alone}`]),
  ].join(", ");
}
