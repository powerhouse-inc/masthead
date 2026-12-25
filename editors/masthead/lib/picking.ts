/**
 * Choosing where a post goes: what can be added, as what, and what a change does
 * to the rest. Whatever goes in, a combination that the documents or the server
 * would refuse never comes out. Channels that get nothing at the moment stay in
 * it, since somebody can connect them until the post goes out; `channelTrouble`
 * says what is wrong with them, and none is offered.
 */
import { waitsForLink } from "../../../lib/deliveries.js";
import type { IntegrationModule } from "../../../integrations/types.js";
import type { Channel, PlaceChoice, PublicationState } from "./newsroom.js";
import { channelTrouble } from "./places.js";
import type { Room } from "./room.js";
import { joined } from "./time.js";

export type { PlaceChoice };
export type PlaceRole = PlaceChoice["role"];
type Places = readonly PlaceChoice[];
export type Preset = PublicationState["presets"][number];

/** What somebody's change has done to other places, in sentences. */
export interface Settled {
  places: PlaceChoice[];
  notes: string[];
}

/** So much later a place follows at first. */
const FIRST_DELAY: Record<PlaceRole, number> = {
  MAIN: 0,
  TEASER: 30,
  COPY: 0,
  POST: 0,
};

/** What can be chosen, in minutes. The documents take up to seven days. */
export const DELAYS = [0, 15, 30, 60, 120, 240, 1440, 2880, 10080];

export const mainIn = (places: Places) =>
  places.find(({ role }) => role === "MAIN");

const place = (
  channelId: string,
  role: PlaceRole,
  delayMinutes = FIRST_DELAY[role],
): PlaceChoice => ({ channelId, role, delayMinutes });

// ── what works ────────────────────────────────────────────────────────────

const givesNoLink = (channelId: string, room: Room) =>
  room.moduleOf(channelId)?.content.returnsLink === "never";

/** Whether the channel can follow this main place as a teaser or a copy. */
function canFollow(
  channelId: string,
  role: "TEASER" | "COPY",
  main: PlaceChoice | undefined,
  room: Room,
): boolean {
  if (!main || main.channelId === channelId) return false;
  return !(
    givesNoLink(main.channelId, room) &&
    waitsForLink({ channelId, role }, room.moduleOf)
  );
}

/**
 * What the channel can be in this post. As the main place it takes the place of
 * the one that is there.
 */
export function rolesFor(
  channelId: string,
  places: Places,
  room: Room,
): PlaceRole[] {
  const roles = room.moduleOf(channelId)?.content.roles ?? [];
  const main = mainIn(places);
  return roles.filter(
    (role) =>
      role === "MAIN" ||
      role === "POST" ||
      canFollow(channelId, role, main, room),
  );
}

/** What people mean when they add the channel, or null if it can't be added. */
function naturalRole(
  channelId: string,
  places: Places,
  room: Room,
): PlaceRole | null {
  const isShort = room.moduleOf(channelId)?.content.shape === "short";
  const wishes: PlaceRole[] = mainIn(places)
    ? isShort
      ? ["TEASER", "POST"]
      : ["COPY", "TEASER", "POST"]
    : isShort
      ? ["POST"]
      : ["MAIN", "POST"];
  const roles = rolesFor(channelId, places, room);
  return wishes.find((role) => roles.includes(role)) ?? null;
}

export interface Offer {
  channelId: string;
  /** What it becomes. */
  role: PlaceRole;
}

/** The channels that can be added now. The main place is chosen by itself. */
export function offers(places: Places, room: Room): Offer[] {
  return room.publication.channels.flatMap(({ id: channelId }) => {
    if (places.some((one) => one.channelId === channelId)) return [];
    if (channelTrouble(channelId, room) !== null) return [];
    const role = naturalRole(channelId, places, room);
    return role === null || role === "MAIN" ? [] : [{ channelId, role }];
  });
}

export interface MainOffer {
  channelId: string;
  /** What one gives up with it. */
  but: string | null;
}

/** The channels that can be the main place, with the one that is. */
export const mainOffers = (places: Places, room: Room): MainOffer[] =>
  room.publication.channels.flatMap(({ id: channelId }) => {
    const isOffered = rolesFor(channelId, places, room).includes("MAIN");
    const isMain = mainIn(places)?.channelId === channelId;
    if (!isOffered || (channelTrouble(channelId, room) !== null && !isMain)) {
      return [];
    }
    const but = givesNoLink(channelId, room)
      ? "Gives no link back, so nothing can point to it"
      : null;
    return [{ channelId, but }];
  });

// ── changes ───────────────────────────────────────────────────────────────

const areOnTheirOwn = (names: string[]) =>
  `${joined(names)} ${names.length > 1 ? "stand on their" : "stands on its"} own now`;

/** Makes the combination one that works, and says what had to change. */
export function settled(wanted: Places, room: Room): Settled {
  const isThere = ({ channelId }: PlaceChoice) =>
    room.moduleOf(channelId) !== undefined;
  const here = wanted.filter(
    (one, index) =>
      isThere(one) &&
      wanted.findIndex(({ channelId }) => channelId === one.channelId) ===
        index,
  );
  const gone = wanted.filter((one) => !isThere(one)).length;
  const main = here.find(
    ({ channelId, role }) =>
      role === "MAIN" && rolesFor(channelId, [], room).includes("MAIN"),
  );
  const alone: string[] = [];
  const out: string[] = [];
  const places = here.flatMap((one): PlaceChoice[] => {
    const { channelId, role } = one;
    if (one === main) return [place(channelId, "MAIN")];
    const beside = main ? [main] : [];
    if (role !== "MAIN" && rolesFor(channelId, beside, room).includes(role)) {
      const { delayMinutes } = one;
      return [{ channelId, role, delayMinutes }];
    }
    const next = naturalRole(channelId, beside, room);
    if (next === null || next === "MAIN") {
      out.push(room.channelName(channelId));
      return [];
    }
    if (next === "POST") alone.push(room.channelName(channelId));
    return [place(channelId, next)];
  });
  const because = main
    ? `, because ${room.channelName(main.channelId)} gives no link back`
    : "";
  return {
    places: main
      ? places.toSorted(
          (a, b) => Number(b.role === "MAIN") - Number(a.role === "MAIN"),
        )
      : places,
    notes: [
      ...(alone.length > 0 ? [`${areOnTheirOwn(alone)}${because}.`] : []),
      ...(out.length > 0
        ? [
            `${joined(out)} ${out.length > 1 ? "are" : "is"} out, because a copy needs ${main ? "that link" : "a main place"}.`,
          ]
        : []),
      ...(gone > 0
        ? [
            gone === 1
              ? "One of its places is gone."
              : `${gone} of its places are gone.`,
          ]
        : []),
    ],
  };
}

/** Another main place, or none. */
export function withMain(
  places: Places,
  channelId: string | null,
  room: Room,
): Settled {
  const old = mainIn(places);
  if (channelId === (old?.channelId ?? null)) {
    return { places: [...places], notes: [] };
  }
  const rest = places.filter(
    (one) => one !== old && one.channelId !== channelId,
  );
  if (channelId === null) return settled(rest, room);
  if (!rolesFor(channelId, [], room).includes("MAIN")) {
    return { places: [...places], notes: [] };
  }
  const main = place(channelId, "MAIN");
  const before = places.find((one) => one.channelId === channelId);
  // It was a copy, so the two trade places.
  const traded =
    old &&
    before?.role === "COPY" &&
    rolesFor(old.channelId, [main], room).includes("COPY")
      ? [place(old.channelId, "COPY", before.delayMinutes)]
      : [];
  // With a main post, short posts are there to point to it.
  const followers = old
    ? rest
    : rest.map((one) =>
        rolesFor(one.channelId, [main], room).includes("TEASER")
          ? place(one.channelId, "TEASER")
          : one,
      );
  return settled([main, ...followers, ...traded], room);
}

/** One place more, as what people mean by it. */
export function withPlace(
  places: Places,
  channelId: string,
  room: Room,
): PlaceChoice[] {
  const role = naturalRole(channelId, places, room);
  if (role === null || places.some((one) => one.channelId === channelId)) {
    return [...places];
  }
  if (role === "MAIN") return withMain(places, channelId, room).places;
  return [...places, place(channelId, role)];
}

export function withoutPlace(
  places: Places,
  channelId: string,
  room: Room,
): Settled {
  if (mainIn(places)?.channelId === channelId) {
    return withMain(places, null, room);
  }
  const rest = places.filter((one) => one.channelId !== channelId);
  return { places: rest, notes: [] };
}

/** Another role for one place. Nothing changes if it can't have it. */
export function withRole(
  places: Places,
  channelId: string,
  role: PlaceRole,
  room: Room,
): PlaceChoice[] {
  const current = places.find((one) => one.channelId === channelId);
  const isPossible = rolesFor(channelId, places, room).includes(role);
  if (!current || current.role === role || !isPossible) return [...places];
  if (role === "MAIN") return withMain(places, channelId, room).places;
  const next = places.map((one) =>
    one === current ? place(channelId, role) : one,
  );
  return settled(next, room).places;
}

export const withDelay = (
  places: Places,
  channelId: string,
  delayMinutes: number,
): PlaceChoice[] =>
  places.map((one) =>
    one.channelId === channelId ? { ...one, delayMinutes } : one,
  );

// ── saved combinations ────────────────────────────────────────────────────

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

// ── what isn't ready ──────────────────────────────────────────────────────

export interface NotReady {
  /** Channels that get nothing at the moment. */
  stuck: {
    channelId: string;
    moduleId: string;
    name: string;
    why: string;
    /** What somebody who may do it can do, if there is something. */
    toDo: string | null;
  }[];
  /** What this publication has no channel for. */
  more: { id: string; name: string }[];
}

/** Why it gets nothing, beside its name. Only for one that `channelTrouble` has. */
function stateOf({ id, enabled, connectionState }: Channel, room: Room) {
  if (!room.moduleOf(id)) {
    return { why: "Its integration is missing here", toDo: null };
  }
  if (!enabled) return { why: "Switched off", toDo: "Switch it on" };
  return connectionState === "NEEDS_RECONNECT"
    ? { why: "Needs a new sign-in", toDo: "Sign in" }
    : { why: "Not connected", toDo: "Connect" };
}

/** What isn't chosen and can't be, with the reason. */
export function notReady(
  places: Places,
  room: Room,
  modules: readonly IntegrationModule[],
): NotReady {
  const { channels } = room.publication;
  return {
    stuck: channels.flatMap((channel) => {
      const { id: channelId, moduleId, name } = channel;
      const isChosen = places.some((one) => one.channelId === channelId);
      return isChosen || channelTrouble(channelId, room) === null
        ? []
        : [{ channelId, moduleId, name, ...stateOf(channel, room) }];
    }),
    more: modules
      .filter(({ id }) => channels.every(({ moduleId }) => moduleId !== id))
      .map(({ id, name }) => ({ id, name })),
  };
}
