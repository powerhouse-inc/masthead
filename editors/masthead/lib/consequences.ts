/**
 * What a change to the publication does to the posts, to be told before it is
 * made. It reads each post in the room of today and in the room afterwards, with
 * what the rest of the app reads it with, and tells the difference.
 */
import { waitsForLink } from "../../../lib/deliveries.js";
import { slotTimes } from "../../../lib/slots.js";
import type { PostDoc, PostState, SlotChoice } from "./newsroom.js";
import {
  heldPlaces,
  inSentence,
  isPending,
  placesOf,
  whyRefused,
} from "./places.js";
import type { Room } from "./room.js";
import { strandedPlaces, upcoming } from "./runsheet.js";
import { goesOut, isApproved, missedSlotOf, slotOf } from "./standing.js";
import { joined } from "./time.js";
import { noWay, waitsFor } from "./waiting.js";

export interface Line {
  post: PostDoc;
  /** When it would go out, or null as long as nobody knows. */
  at: number | null;
  /** A sentence, or two. */
  text: string;
}

const isOpen = ({ status }: PostState) =>
  status !== "PUBLISHED" && status !== "ARCHIVED";

const byTime = (one: Line, other: Line) =>
  (one.at ?? Infinity) - (other.at ?? Infinity) || 0;

/** The next ones first, and at the end what has no time. */
const inOrder = <T extends Line>(lines: T[]): T[] =>
  lines.toSorted((one, other) =>
    one.at === other.at ? 0 : byTime(one, other),
  );

/** The slot that the post has and hasn't missed. */
const aheadOf = (state: PostState, room: Room): number | null =>
  missedSlotOf(state, room.rules) === null ? slotOf(state) : null;

// ── a channel that gets nothing any more ──────────────────────────────────

/** The places of a post that are still to come, as things are. */
function pendingOf(post: PostDoc, room: Room, now: number): string[] {
  const { status, destinations } = post.state;
  if (status === "PUBLISHING") {
    // Those that wait in vain already have nothing left to lose.
    const stranded = strandedPlaces(post.state, room, now);
    return upcoming(post, room)
      .map(({ channelId }) => channelId)
      .filter((channelId) => !stranded.includes(channelId));
  }
  return destinations.map(({ channelId }) => channelId);
}

function withoutPlaces(
  post: PostDoc,
  held: string[],
  channelId: string,
  room: Room,
  pending: string[],
): string {
  const { state } = post;
  if (state.status === "PUBLISHING") {
    return `Goes on without ${joined(held.map((id) => inSentence(id, room)))}.`;
  }
  const isCertain = isApproved(state, room.rules);
  const goes = isCertain ? "goes" : "would go";
  const left = pending.filter((id) => !held.includes(id));
  if (left.length > 0) {
    const names = held.map((id) => inSentence(id, room));
    return `${isCertain ? "Goes" : "Would go"} out without ${joined(names)}.`;
  }
  const waiting = held
    .filter((id) => id !== channelId)
    .map((id) => room.channelName(id));
  if (waiting.length === 0) return `Nothing of it ${goes} out.`;
  const wait = waiting.length === 1 ? "waits" : "wait";
  return `Nothing of it ${goes} out: ${joined(waiting)} ${wait} for the link from ${inSentence(channelId, room)}.`;
}

/**
 * What a person couldn't do there any more, for a post that is on its way: bring
 * back its link, or send it again. Null if nobody has to do anything there.
 */
function withoutHelp(
  { state }: PostDoc,
  channelId: string,
  before: Room,
  isGone: boolean,
): string | null {
  const status = state.deliveries.find(
    (one) => one.channelId === channelId,
  )?.status;
  if (state.status !== "PUBLISHING" || status === undefined) return null;
  const main = state.destinations.find(({ role }) => role === "MAIN");
  const waiting =
    main?.channelId === channelId
      ? placesOf(state)
          .filter(
            (place) =>
              waitsForLink(place, before.moduleOf) &&
              isPending(state, place.channelId),
          )
          .map((place) => before.channelName(place.channelId))
      : [];
  const inVain =
    waiting.length > 0
      ? ` ${joined(waiting)} would wait for ${status === "NEEDS_ACTION" ? "it" : "its link"} in vain.`
      : "";
  // Switched off, a channel only gets nothing new. Its links can still come.
  if (status === "NEEDS_ACTION" && isGone) {
    return `Nobody could bring back its link any more.${inVain}`;
  }
  if (status === "FAILED")
    return `It failed, and couldn’t be sent again.${inVain}`;
  if (status === "NEEDS_APPROVAL") {
    return `Its changed text couldn’t go out there, even once it is approved.${inVain}`;
  }
  if (status === "UNCLEAR") {
    return `If it hasn’t arrived, it couldn’t be sent there again.${inVain}`;
  }
  return null;
}

/**
 * The posts that lose something once the channel gets nothing any more, because
 * it is off, disconnected or gone. Not those that it wouldn't get today either.
 */
export function placesLost(
  posts: readonly PostDoc[],
  before: Room,
  afterwards: Room,
  channelId: string,
  now: number,
): Line[] {
  const lines = posts.flatMap((post): Line[] => {
    const { state } = post;
    if (!isOpen(state)) return [];
    const isGone = !afterwards.channel(channelId);
    const help = withoutHelp(post, channelId, before, isGone);
    if (help !== null) return [{ post, at: null, text: help }];
    const pending = pendingOf(post, before, now);
    if (!pending.includes(channelId)) return [];
    const was = heldPlaces(state, before);
    const held = heldPlaces(state, afterwards).filter((id) =>
      pending.includes(id),
    );
    if (held.every((id) => was.includes(id))) return [];
    const time = upcoming(post, before).find(
      (place) => place.channelId === channelId,
    );
    return [
      {
        post,
        at: time?.at ?? null,
        text: withoutPlaces(post, held, channelId, before, pending),
      },
    ];
  });
  return inOrder(lines);
}

// ── other review rules, or other reviewers ────────────────────────────────

export interface Verdict extends Line {
  /** It is held up now, and wasn't before. */
  isWorse: boolean;
}

const lower = (text: string) => text.slice(0, 1).toLowerCase() + text.slice(1);

function verdictOf(
  post: PostDoc,
  before: Room,
  afterwards: Room,
): Omit<Verdict, "post" | "at"> | null {
  const { state } = post;
  if (state.status === "APPROVED") {
    const [was, is] = [before, afterwards].map(({ rules }) =>
      isApproved(state, rules),
    );
    if (was === is) return null;
    if (was) {
      const text =
        "Isn’t approved any more, and stays here unless it is approved again.";
      return { text, isWorse: true };
    }
    const text = goesOut(state, afterwards)
      ? "Counts as approved, and goes out by itself."
      : "Counts as approved.";
    return { text, isWorse: false };
  }
  const places =
    state.status === "IN_REVIEW"
      ? [undefined]
      : state.deliveries
          .filter(({ status }) => status === "NEEDS_APPROVAL")
          .map(({ channelId }) => channelId);
  for (const channelId of places) {
    const [was, is] = [before, afterwards].map((room) =>
      waitsFor(state, room, channelId),
    );
    if (was === is) continue;
    const what =
      channelId === undefined
        ? ""
        : `The text for ${inSentence(channelId, before)}: `;
    if (is === null) {
      const why =
        noWay(state, afterwards, channelId) ?? "Nobody can approve it.";
      return { text: what + (what ? lower(why) : why), isWorse: true };
    }
    const instead = was === null ? "" : ` instead of ${was}`;
    const text = `${what === "" ? "Waits" : `${what}waits`} for ${is}${instead}.`;
    return { text, isWorse: false };
  }
  return null;
}

/** The posts whose approval, or whose reviewers, the change concerns. */
export function verdictsChanged(
  posts: readonly PostDoc[],
  before: Room,
  afterwards: Room,
): Verdict[] {
  const lines = posts.flatMap((post): Verdict[] => {
    const verdict = verdictOf(post, before, afterwards);
    // The post itself may lack something. That is told elsewhere.
    if (!verdict || whyRefused(post.state, before) !== null) return [];
    const at = aheadOf(post.state, before) ?? aheadOf(post.state, afterwards);
    return [{ post, at, ...verdict }];
  });
  return inOrder(lines);
}

// ── slots that fall at other times ────────────────────────────────────────

/** Whether one of the weekly slots falls on this moment. */
function isSlot({ publication: { slots, timezone } }: Room, at: number) {
  const [from, to] = [new Date(at), new Date(at + 1)];
  return slotTimes(slots, timezone ?? "UTC", from, to).length > 0;
}

/** The planned posts that sit in a slot today, and wouldn't afterwards. */
export function offSlot(
  posts: readonly PostDoc[],
  before: Room,
  afterwards: Room,
  now: number,
): Line[] {
  const lines = posts.flatMap((post): Line[] => {
    const { state } = post;
    const at = aheadOf(state, before);
    if (!isOpen(state) || state.status === "PUBLISHING") return [];
    if (at === null || at <= now) return [];
    if (!isSlot(before, at) || isSlot(afterwards, at)) return [];
    const name = before.times.when(at, now);
    const then = afterwards.times.when(at, now);
    const text =
      name === then
        ? "Keeps its time, outside of any slot."
        : `Keeps its moment, which is ${then} then. That isn’t a slot.`;
    return [{ post, at, text }];
  });
  return inOrder(lines);
}

export interface Move {
  postId: string;
  was: number;
  slot: Required<SlotChoice>;
}

const WEEK = 7 * 24 * 60 * 60_000;
/** Day 0 is a Thursday. Weeks start on Monday. */
const weekOf = (day: number) => Math.floor((day + 3) / 7);

/**
 * Where the posts would go if each stayed in its slot: to the time at which the
 * slot falls in the same week. Make the moves in this order, one after another,
 * and none lands on a post that is still to be moved.
 */
export function movesAlong(
  lines: readonly Line[],
  before: Room,
  afterwards: Room,
  now: number,
): { moves: Move[]; tooLate: Line[] } {
  const { slots, timezone } = afterwards.publication;
  const moves: Move[] = [];
  const tooLate: Line[] = [];
  for (const line of lines) {
    const { post, at } = line;
    const slotId = post.state.schedule?.slotId;
    if (at === null || slotId == null) continue;
    const week = weekOf(before.times.day(at));
    const next = slotTimes(
      slots.filter(({ id }) => id === slotId),
      timezone ?? "UTC",
      new Date(at - WEEK),
      new Date(at + WEEK),
    ).find((time) => weekOf(afterwards.times.day(time.at.getTime())) === week);
    if (!next) continue;
    if (next.at.getTime() <= now) tooLate.push(line);
    else moves.push({ postId: post.id, was: at, slot: next });
  }
  const isLater = moves.some(({ was, slot }) => slot.at.getTime() > was);
  const order = isLater ? -1 : 1;
  return {
    moves: moves.sort((one, other) => order * (one.was - other.was)),
    tooLate,
  };
}

// ── presets without a channel ─────────────────────────────────────────────

export interface PresetLost {
  name: string;
  /** All of it goes, since no post could use what is left. */
  disappears: boolean;
}

/** The presets that lose a place, or go with it. */
export const presetsLost = (
  { publication: { presets } }: Room,
  { publication: afterwards }: Room,
): PresetLost[] =>
  presets.flatMap(({ id, name, destinations }) => {
    const left = afterwards.presets.find((preset) => preset.id === id);
    const disappears = left === undefined;
    const isSame = left?.destinations.length === destinations.length;
    return isSame ? [] : [{ name, disappears }];
  });
