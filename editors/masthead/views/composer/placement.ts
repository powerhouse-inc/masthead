/** Which places a post can have, and what a change of them means. */
import { waitsForLink } from "../../../../lib/deliveries.js";
import type {
  Destination,
  DestinationChoice,
  PostState,
} from "../../lib/newsroom.js";
import { channelTrouble, inSentence } from "../../lib/places.js";
import type { Room } from "../../lib/room.js";
import { capital, delayText, joined } from "../../lib/time.js";

type Role = Destination["role"];

export const ROLE_NAMES: Record<Role, string> = {
  MAIN: "Main place",
  TEASER: "Teaser",
  COPY: "Copy of the post",
  POST: "On its own",
};

/** What each role does, for the menu that offers it. */
export const ROLE_HINTS: Record<Role, string> = {
  MAIN: "It gets the whole post. Teasers point to it.",
  TEASER: "A short text with the link to the main place.",
  COPY: "It gets the whole post again, after the main place.",
  POST: "A text of its own that points to nothing.",
};

/** As it is, without its text and its image: they stay as they are. */
export const choiceOf = ({
  channelId,
  role,
  delayMinutes,
}: Destination): DestinationChoice => ({ channelId, role, delayMinutes });

/** With its text and image, for putting it back. */
export const wholeChoiceOf = (place: Destination): DestinationChoice => ({
  ...choiceOf(place),
  text: place.text,
  mediaId: place.mediaId,
  withoutMedia: place.withoutMedia,
});

const mainOf = ({ destinations }: PostState) =>
  destinations.find(({ role }) => role === "MAIN");

const rolesAt = (channelId: string, room: Room) =>
  room.moduleOf(channelId)?.content.roles ?? [];

const pointsToMain = ({ role }: Destination) =>
  role === "TEASER" || role === "COPY";

/**
 * All places with another main one, in one go: teasers and copies stay, with
 * their texts, and point to the new one. What was the main place gets a copy, or
 * goes if it takes none. Null if it is the main place already.
 */
export function withMain(
  state: PostState,
  channelId: string,
  room: Room,
): DestinationChoice[] | null {
  const old = mainOf(state);
  if (old?.channelId === channelId) return null;
  const next: DestinationChoice = { channelId, role: "MAIN", delayMinutes: 0 };
  const places = state.destinations.flatMap((place): DestinationChoice[] => {
    if (place.channelId === channelId) return [next];
    if (place !== old) return [choiceOf(place)];
    return rolesAt(old.channelId, room).includes("COPY")
      ? [{ channelId: old.channelId, role: "COPY", delayMinutes: 0 }]
      : [];
  });
  const isThere = state.destinations.some(
    (place) => place.channelId === channelId,
  );
  return isThere ? places : [...places, next];
}

/**
 * Takes that back in the places as they are by then. Only the two that have
 * changed go back, so whatever others have added or written since stays.
 */
export function mainBack(
  { destinations: before }: PostState,
  now: readonly Destination[],
  channelId: string,
): DestinationChoice[] {
  const old = before.find(({ role }) => role === "MAIN");
  const was = before.find((place) => place.channelId === channelId);
  const back = now.flatMap((place): DestinationChoice[] => {
    if (place.channelId === channelId) {
      if (was) return [choiceOf(was)];
      // It came with the change. Words in it since then are kept as a copy.
      return place.text?.trim() ? [{ ...choiceOf(place), role: "COPY" }] : [];
    }
    if (place.channelId === old?.channelId) return [choiceOf(old)];
    return [choiceOf(place)];
  });
  const isGone = old && !now.some((one) => one.channelId === old.channelId);
  return isGone ? [wholeChoiceOf(old), ...back] : back;
}

export interface MainChoice {
  channelId: string;
  /** Why it can't be the main place, or null if it can. */
  why: string | null;
  /** What becomes of the others. */
  says: string;
}

/** The other places that take the whole post, in the post or not. */
export function mainsFor(state: PostState, room: Room): MainChoice[] {
  const old = mainOf(state);
  const teasers = state.destinations.filter(({ role }) => role === "TEASER");
  const needsLink = state.destinations.some(
    (place) => place !== old && waitsForLink(place, room.moduleOf),
  );
  return room.publication.channels
    .filter(
      ({ id }) => id !== old?.channelId && rolesAt(id, room).includes("MAIN"),
    )
    .map(({ id }) => {
      const trouble = channelTrouble(id, room);
      const isMute = room.moduleOf(id)?.content.returnsLink === "never";
      const why =
        trouble ??
        (isMute && needsLink
          ? "It gives no link back, and the teasers need one."
          : null);
      const isCopied =
        old !== undefined && rolesAt(old.channelId, room).includes("COPY");
      const says = [
        ...(old
          ? [
              `${capital(inSentence(old.channelId, room))} ${isCopied ? "gets a copy then" : "goes out of the post"}.`,
            ]
          : []),
        ...(teasers.length > 0
          ? [`Teasers point to ${inSentence(id, room)} and keep their texts.`]
          : []),
      ].join(" ");
      return { channelId: id, why, says };
    });
}

/** What a new place is for, by what there is and what it takes. */
function roleFor(state: PostState, roles: readonly Role[]): Role | null {
  const order: Role[] = mainOf(state)
    ? ["TEASER", "COPY", "POST"]
    : ["MAIN", "POST"];
  return order.find((role) => roles.includes(role)) ?? null;
}

export interface Addable {
  channelId: string;
  moduleId: string;
  name: string;
  /** Null if it can't be added, and `why` says the reason. */
  choice: DestinationChoice | null;
  says: string;
}

const USUAL_DELAY = 30;

/** Every channel that the post doesn't go to. */
export function addable(state: PostState, room: Room): Addable[] {
  const last = state.destinations.findLast(({ role }) => role === "TEASER");
  return room.publication.channels
    .filter(
      ({ id }) => !state.destinations.some(({ channelId }) => channelId === id),
    )
    .map(({ id, moduleId, name }) => {
      const base = { channelId: id, moduleId, name };
      const trouble = channelTrouble(id, room);
      if (trouble) return { ...base, choice: null, says: `${trouble} first` };
      const roles = room.moduleOf(id)?.content.roles ?? [];
      const role = roleFor(state, roles);
      if (role === null) {
        const says = "It takes only a copy, which needs a main place first";
        return { ...base, choice: null, says };
      }
      const delayMinutes =
        role === "TEASER" ? (last?.delayMinutes ?? USUAL_DELAY) : 0;
      const choice = { channelId: id, role, delayMinutes };
      const when =
        role === "TEASER"
          ? delayMinutes === 0
            ? ", at once"
            : `, ${delayText(delayMinutes)} after the main place`
          : "";
      return { ...base, choice, says: `${ROLE_NAMES[role]}${when}` };
    });
}

export interface RoleChoice {
  role: Role;
  /** Why not, or null if it can. */
  why: string | null;
}

/** The roles that its integration offers, with why some aren't possible now. */
export function rolesOf(
  state: PostState,
  channelId: string,
  room: Room,
): RoleChoice[] {
  const roles = rolesAt(channelId, room);
  const main = mainOf(state);
  const pointing = state.destinations.filter(
    (place) => place.channelId !== channelId && pointsToMain(place),
  );
  return roles.map((role) => {
    const isMain = main?.channelId === channelId;
    if (role === "MAIN") {
      const other = mainsFor(state, room).find(
        (one) => one.channelId === channelId,
      );
      return { role, why: isMain ? null : (other?.why ?? null) };
    }
    if (isMain && pointing.length > 0) {
      return { role, why: pointsToIt(pointing, room) };
    }
    const needsMain = role === "TEASER" || role === "COPY";
    const why =
      needsMain && (!main || isMain) ? "It needs another main place." : null;
    return { role, why };
  });
}

const pointsToIt = (pointing: readonly Destination[], room: Room) => {
  const names = joined(pointing.map((one) => room.channelName(one.channelId)));
  const points = pointing.length > 1 ? "point" : "points";
  return `${names} ${points} to it. Make another place the main one first.`;
};

/** Why it can't be taken out, or null if it can. */
export function whyItStays(
  state: PostState,
  channelId: string,
  room: Room,
): string | null {
  if (mainOf(state)?.channelId !== channelId) return null;
  const pointing = state.destinations.filter(pointsToMain);
  return pointing.length > 0 ? pointsToIt(pointing, room) : null;
}

/** What a new place means for the approval. */
export const addingMeans = ({ status }: PostState): string | null =>
  status === "APPROVED"
    ? "The post is approved. With another place it goes back to review, and it doesn’t go out before somebody approves it again."
    : status === "IN_REVIEW"
      ? "What goes there needs an approval, too."
      : null;

/** What a place less means for it. */
export const removingMeans = ({ status }: PostState): string =>
  status === "APPROVED"
    ? "Its text goes with it. The approval stays, but putting it back needs a new one."
    : "Its text goes with it.";

/** Up to a week, in the steps that people think in. */
export const DELAYS = [
  0, 5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240, 360, 480, 720, 1440, 2880,
  4320, 10_080,
];

/** When this place gets it, as a sentence about the open tab. */
export function placeSays(
  state: PostState,
  place: Destination,
  room: Room,
): string {
  const main = mainOf(state);
  const { role, delayMinutes, channelId } = place;
  const after = main ? inSentence(main.channelId, room) : "the main place";
  if (role === "MAIN") {
    if (place.text?.trim()) return "Main place, with a text of its own.";
    return room.moduleOf(channelId)?.delivery.kind === "handoff"
      ? "Main place, with the whole post. Somebody publishes it there by hand."
      : "Main place, with the whole post.";
  }
  if (role === "POST") return "Stands on its own.";
  const waits = waitsForLink(place, room.moduleOf);
  const when =
    delayMinutes === 0
      ? waits
        ? `as soon as ${after} is out`
        : "together with the main place"
      : `${delayText(delayMinutes)} after ${after}`;
  return `${ROLE_NAMES[role]}, ${when}.`;
}
