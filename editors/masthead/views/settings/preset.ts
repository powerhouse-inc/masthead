/** A preset while it is made, and in words. */
import type { IntegrationModule } from "../../../../integrations/types.js";
import type {
  DestinationChoice,
  PublicationState,
} from "../../lib/newsroom.js";
import type { Room } from "../../lib/room.js";
import { inSentence } from "../../lib/places.js";
import { delayText } from "../../lib/time.js";

export type Preset = PublicationState["presets"][number];
export type PresetPlace = Preset["destinations"][number];
type Role = DestinationChoice["role"];

export const ROLE_NAMES: Record<Role, string> = {
  MAIN: "The main place",
  TEASER: "A teaser with the link",
  COPY: "A copy of the post",
  POST: "A post of its own",
};

/** The delays that are offered. Another one that is there already is added. */
export const delaysFor = (minutes: number): number[] =>
  [...new Set([0, 15, 30, 60, 120, 240, 720, 1440, 2880, 10080, minutes])].sort(
    (one, other) => one - other,
  );

/** The same places, with this channel in that role, or without it. */
export function withPlace(
  places: readonly PresetPlace[],
  channelId: string,
  role: Role | null,
): PresetPlace[] {
  const old = places.find((place) => place.channelId === channelId);
  const others = places.filter((place) => place.channelId !== channelId);
  if (role === null) return others;
  // There is one main place, and it goes first and at once.
  const isMain = role === "MAIN";
  const rest = isMain
    ? others.filter((place) => place.role !== "MAIN")
    : others;
  const usual = role === "TEASER" ? 30 : 0;
  const delayMinutes = isMain ? 0 : (old?.delayMinutes ?? usual);
  const place = { channelId, role, delayMinutes };
  if (isMain) return [place, ...rest];
  return old && !isMain
    ? places.map((one) => (one.channelId === channelId ? place : one))
    : [...rest, place];
}

/** The roles that the module offers, in the order in which people think. */
export const rolesOf = (module: IntegrationModule | undefined): Role[] =>
  (["MAIN", "TEASER", "COPY", "POST"] as const).filter((role) =>
    module?.content.roles.includes(role),
  );

/** `The blog, then X after 30 min and Discord after 2 h`. */
export function presetSays({ destinations }: Preset, room: Room): string {
  const main = destinations.find(({ role }) => role === "MAIN");
  const others = destinations
    .filter((place) => place !== main)
    .toSorted((one, other) => one.delayMinutes - other.delayMinutes)
    .map(({ channelId, delayMinutes }) => {
      const name = inSentence(channelId, room);
      return delayMinutes === 0
        ? name
        : `${name} after ${delayText(delayMinutes)}`;
    });
  const list = new Intl.ListFormat("en-GB").format(others);
  const text = !main
    ? list
    : others.length === 0
      ? inSentence(main.channelId, room)
      : `${inSentence(main.channelId, room)}, then ${list}`;
  return text.slice(0, 1).toUpperCase() + text.slice(1);
}
