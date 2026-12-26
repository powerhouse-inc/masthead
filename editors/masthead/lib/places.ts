/**
 * Whether the places of a post can get it, and what to do if not. An approval
 * says that people want it to go out. This says what is in the way all the same:
 * the post as a whole, the text for one place, or its channel.
 */
import { textAndMedia } from "../../../document-models/post/fingerprint.js";
import {
  missingIn,
  type Missing,
} from "../../../document-models/post/complete.js";
import {
  blocking,
  problems,
  type Problem,
  type ProblemCode,
} from "../../../lib/compose.js";
import { waitsForLink } from "../../../lib/deliveries.js";
import type { Destination, PostState } from "./newsroom.js";
import { refusalOf } from "./refusals.js";
import type { Room } from "./room.js";
import { joined } from "./time.js";

/** Its places as people think of them: the main one, then by when they follow. */
export const placesOf = ({ destinations }: PostState): Destination[] =>
  destinations.toSorted(
    (one, other) =>
      Number(other.role === "MAIN") - Number(one.role === "MAIN") ||
      one.delayMinutes - other.delayMinutes,
  );

/** Its name in the middle of a sentence. */
export const inSentence = (channelId: string, room: Room): string => {
  const name = room.channelName(channelId);
  return name === "Blog" ? "the blog" : name;
};

// ── the post as a whole ───────────────────────────────────────────────────

/**
 * What an approved post lacks so that the document refuses to publish it, and
 * no place gets it. Somebody may have taken it away after it was submitted.
 */
const lacks = (state: PostState): Missing | null =>
  state.status === "APPROVED" ? missingIn(state) : null;

const TO_DO: Record<Missing["error"], string> = {
  DestinationNeeded: "Choose where it goes",
  TextNeeded: "Write its text",
  TitleNeeded: "Give it a title",
  LinkNotFilled: "Change the text for",
};

/** What to do about that, or null if there is nothing. */
export function refusalTrouble(state: PostState, room: Room): string | null {
  const missing = lacks(state);
  if (!missing) return null;
  const { error, channelId } = missing;
  const name = channelId === null ? "" : ` ${room.channelName(channelId)}`;
  return `${TO_DO[error]}${name}`;
}

/** The same in sentences. The first of them starts like `opening`. */
export function whyRefused(
  state: PostState,
  room: Room,
  opening = "Nothing of it goes out like this",
): string | null {
  const missing = lacks(state);
  if (!missing) return null;
  const { error, channelId } = missing;
  const where =
    channelId === null
      ? ""
      : `, because of the text for ${inSentence(channelId, room)}`;
  const { message } = refusalOf({ name: error });
  return `${opening}${where}. ${message}`;
}

// ── the text for one place ────────────────────────────────────────────────

type Troubles = ReadonlyMap<string, Problem>;
const known = new WeakMap<Room, WeakMap<PostState, Troubles>>();

/** Whether the place still has to get a post that is on its way. */
export const isPending = ({ deliveries }: PostState, channelId: string) =>
  deliveries.some(
    (one) =>
      one.channelId === channelId &&
      (one.status === "WAITING" || one.status === "QUEUED"),
  );

/**
 * What the places that are still to come can't take, though it is approved.
 * `problems` was asked when the post was submitted, and not after a change.
 */
function textTroubles(state: PostState, room: Room): Troubles {
  const isOnItsWay = state.status === "PUBLISHING";
  if (state.status !== "APPROVED" && !isOnItsWay) return new Map();
  const ofRoom = known.get(room) ?? new WeakMap<PostState, Troubles>();
  known.set(room, ofRoom);
  const before = ofRoom.get(state);
  if (before) return before;
  const troubles = new Map<string, Problem>();
  // Only the texts count here, by the limits of each connection.
  const fine = (channelId: string) => ({
    enabled: true,
    connected: true,
    settings: room.channel(channelId)?.settings,
  });
  for (const problem of blocking(problems(state, room.moduleOf, fine))) {
    const { channelId, code } = problem;
    // A channel that is gone has sentences of its own.
    if (channelId === null || code === "channel-gone") continue;
    if (isOnItsWay && !isPending(state, channelId)) continue;
    if (!troubles.has(channelId)) troubles.set(channelId, problem);
  }
  ofRoom.set(state, troubles);
  return troubles;
}

/** What to change, if it isn't the text. */
const CHANGES: Partial<Record<ProblemCode, string>> = {
  "role-not-offered": "Choose another role for",
  "main-without-link": "Choose another role for",
  "address-missing": "Add an address for",
  "alt-missing": "Add a description for",
  "alt-too-long": "Shorten the description for",
  "media-missing": "Add an image or video for",
  "media-type": "Change the file for",
  "media-size": "Change the file for",
  "media-shape": "Change the file for",
  "media-length": "Change the file for",
};

/**
 * What nobody can change any more once the post is on its way. A place that has
 * refused it can still get another text or file, and nothing else.
 */
const FIXED: Partial<Record<ProblemCode, string>> = {
  "title-missing": "It has no title",
  "address-missing": "It has no address",
  "role-not-offered": "It has the wrong role there",
  "main-without-link": "It has the wrong role there",
  "alt-missing": "Its file has no description",
  "alt-too-long": "The description of its file is too long",
};

/**
 * What could go to the place instead of its file: another one of the post, or
 * none. Null if neither would do. Nobody can add a file any more by then.
 */
function insteadOfFile(
  state: PostState,
  channelId: string,
  room: Room,
): "with another file" | "without the file" | null {
  const place = state.destinations.find((one) => one.channelId === channelId);
  if (!place) return null;
  const own = textAndMedia(state, place).mediaId;
  const works = (mediaId: string | null) => {
    const change = { mediaId, withoutMedia: mediaId === null };
    const destinations = state.destinations.map((one) =>
      one === place ? { ...one, ...change } : one,
    );
    const fine = () => ({
      enabled: true,
      connected: true,
      settings: room.channel(channelId)?.settings,
    });
    const all = problems({ ...state, destinations }, room.moduleOf, fine);
    return !blocking(all).some(
      (one) => one.channelId === channelId && /^(?:media|alt)-/.test(one.code),
    );
  };
  if (state.media.some(({ id }) => id !== own && works(id))) {
    return "with another file";
  }
  return works(null) ? "without the file" : null;
}

/** What is in the way of a post on its way, and what can still be done. */
function whyLocked(
  state: PostState,
  { code, message }: Problem,
  channelId: string,
  room: Room,
) {
  const name = room.channelName(channelId);
  const fixed = FIXED[code];
  if (fixed === undefined) {
    const what = code.startsWith("media-") ? "file" : "text";
    return `${message} The ${what} is locked now, and can be changed once ${name} has refused it.`;
  }
  const instead = code.startsWith("alt-")
    ? insteadOfFile(state, channelId, room)
    : null;
  const other =
    instead === null
      ? ""
      : `, or send it ${instead} once ${name} has refused it`;
  return `${fixed}, and that can’t be changed any more. Leave ${inSentence(channelId, room)} out${other}.`;
}

/** Why the place can't take an approved text, or null if it can. */
export function whyUnfit(
  state: PostState,
  channelId: string,
  room: Room,
): string | null {
  const trouble = textTroubles(state, room).get(channelId);
  if (trouble === undefined) return null;
  const why =
    state.status === "PUBLISHING"
      ? whyLocked(state, trouble, channelId, room)
      : trouble.message;
  return `${room.channelName(channelId)} can’t get it like this. ${why}`;
}

function unfitTrouble(state: PostState, channelId: string, room: Room) {
  const trouble = textTroubles(state, room).get(channelId);
  if (trouble === undefined) return null;
  const name = room.channelName(channelId);
  // Nobody can change it at the moment.
  if (state.status === "PUBLISHING") {
    const isFile = /^(media|alt)-/.test(trouble.code);
    return trouble.code === "title-missing"
      ? `${name} can’t take it without a title`
      : `${name} can’t take its ${isFile ? "image" : "text"}`;
  }
  if (trouble.code === "title-missing") return TO_DO.TitleNeeded;
  return `${CHANGES[trouble.code] ?? "Change the text for"} ${name}`;
}

// ── its channel ───────────────────────────────────────────────────────────

/**
 * What is the matter with a channel, beside its name, or null if it can get
 * something. The same words wherever it is told.
 */
export function channelStands(channelId: string, room: Room): string | null {
  const channel = room.channel(channelId);
  if (!channel) return "Gone";
  if (!room.moduleOf(channelId)) return "Not available here";
  if (!channel.enabled) return "Switched off";
  if (channel.connectionState === "NEEDS_RECONNECT") {
    return room.moduleOf(channelId)?.signIn
      ? "Needs a new sign-in"
      : "Has to be connected again";
  }
  return channel.connectionState === "DISCONNECTED" ? "Not connected" : null;
}

/** The same with its name, as a sentence. */
export function channelTrouble(channelId: string, room: Room): string | null {
  const stands = channelStands(channelId, room);
  if (stands === null) return null;
  const channel = room.channel(channelId);
  if (!channel) return "A place is gone";
  const says = stands
    .replace(/^Not /, "isn’t ")
    .replace(/^Switched /, "is switched ")
    .replace(/^(?:Needs|Has) /, (verb) => verb.toLowerCase());
  return `${channel.name} ${says}`;
}

// ── all of it ─────────────────────────────────────────────────────────────

/** What to do so that the place can get the post, or null if it can. */
export const placeTrouble = (
  state: PostState,
  channelId: string,
  room: Room,
): string | null =>
  channelTrouble(channelId, room) ?? unfitTrouble(state, channelId, room);

/** Why the place can't get the post, as a whole sentence. */
export function whyStuck(
  state: PostState,
  channelId: string,
  room: Room,
): string | null {
  if (channelTrouble(channelId, room) === null) {
    return whyUnfit(state, channelId, room);
  }
  const channel = room.channel(channelId);
  if (!channel) return "One of its places is gone.";
  const { name } = channel;
  if (!room.moduleOf(channelId)) {
    return `${name} gets nothing, because its integration is missing here. Take it out of the post, or ask an admin.`;
  }
  const until = !channel.enabled
    ? "it is switched on"
    : channel.connectionState === "NEEDS_RECONNECT"
      ? room.moduleOf(channelId)?.signIn
        ? "somebody signs in there again"
        : "it is connected again"
      : "it is connected";
  return `${name} gets nothing until ${until}.`;
}

/** The places that are still to come and can't get anything by themselves. */
export function stuckPlaces(state: PostState, room: Room): string[] {
  const { status } = state;
  if (status === "PUBLISHED" || status === "ARCHIVED") return [];
  return placesOf(state)
    .map(({ channelId }) => channelId)
    .filter(
      (channelId) =>
        placeTrouble(state, channelId, room) !== null &&
        (status !== "PUBLISHING" || isPending(state, channelId)),
    );
}

/**
 * The places that get nothing as things are: by themselves, because they wait
 * for the link of a main place that gets nothing, or because the document
 * refuses the whole post.
 */
export function heldPlaces(state: PostState, room: Room): string[] {
  const all = placesOf(state);
  if (lacks(state)) return all.map(({ channelId }) => channelId);
  const stuck = stuckPlaces(state, room);
  const main = all.find(({ role }) => role === "MAIN");
  if (!main || !stuck.includes(main.channelId)) return stuck;
  const waiting = all
    .filter((place) => waitsForLink(place, room.moduleOf))
    .map(({ channelId }) => channelId)
    .filter((channelId) => !stuck.includes(channelId));
  return [...stuck, ...waiting];
}

/** Why those get nothing, in sentences. */
export function whyHeld(state: PostState, room: Room): string[] {
  const stuck = stuckPlaces(state, room);
  const refused = whyRefused(state, room);
  if (refused !== null) {
    // With what is in the way of the channels, which is another matter.
    const off = stuck.filter((id) => channelTrouble(id, room) !== null);
    return [refused, ...off.flatMap((id) => whyStuck(state, id, room) ?? [])];
  }
  const waiting = heldPlaces(state, room)
    .filter((channelId) => !stuck.includes(channelId))
    .map(room.channelName);
  const main = state.destinations.find(({ role }) => role === "MAIN");
  return [
    ...stuck.flatMap((channelId) => whyStuck(state, channelId, room) ?? []),
    ...(main && waiting.length > 0
      ? [
          `${joined(waiting)} ${waiting.length > 1 ? "wait" : "waits"} for the link from ${inSentence(main.channelId, room)}.`,
        ]
      : []),
  ];
}
