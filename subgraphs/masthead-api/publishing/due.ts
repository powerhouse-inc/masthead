/**
 * When a place was to go. Two hours after that, nothing goes by itself any more,
 * whatever has happened in between. So it only ever comes from the post's time,
 * from its main post, from people and from the channel, and never from a date
 * that Masthead has written down about its own work.
 */
import { textAndMedia } from "../../../document-models/post/fingerprint.js";
import { pointsToMain } from "../../../document-models/shared/checks.js";
import { waitsForLink, type ModuleOf } from "../../../lib/deliveries.js";
import type { Row } from "./ledger.js";
import { resultIn, type State } from "./step.js";

const MINUTE = 60_000;

type Destination = State["destinations"][number];

/** Whether a place can't go without the main post's link. */
export const needsLink = (
  state: State,
  moduleOf: ModuleOf,
  place: Destination,
): boolean =>
  waitsForLink(place, moduleOf) ||
  // A copy that names no main address, but has a {link} in its text.
  (pointsToMain(place.role) &&
    textAndMedia(state, place).text.includes("{link}"));

/**
 * Since when the main post is out, for what points to it. If that isn't known
 * for certain, it is the earliest that it can have been: then a person is asked
 * too early, and nothing goes late by surprise, or a second time after a
 * restore. So it is never the moment in which somebody has said that it is there.
 */
export function outSince(
  /** When the main post was to go. */
  planned: number,
  row: Row | undefined,
): number {
  const result = row && resultIn(row);
  if (result?.kind === "sent" && result.at) return Date.parse(result.at);
  const mayBeOut =
    result === undefined || result.kind === "unclear" || row?.unsure;
  // Of several tries, the first one can be what is out.
  const first = row?.unsure_since ?? row?.handed_at;
  const tried = result?.kind === "sent" || mayBeOut ? first : null;
  return tried == null ? planned : Date.parse(tried);
}

/** When a place was to go, in the time of `Date`. Null as long as nobody knows. */
export function dueOf(
  state: State,
  channelId: string,
  rows: readonly Row[],
  moduleOf: ModuleOf,
): number | null {
  const rowOf = (id: string) =>
    rows.find(({ channel_id }) => channel_id === id);
  const place = state.destinations.find((one) => one.channelId === channelId);
  const delivery = state.deliveries.find((one) => one.channelId === channelId);
  if (!place || !delivery) return null;
  const own = rowOf(channelId)?.due_at ?? null;
  const first = firstDue(state, place, rowOf, moduleOf);
  if (own === null && first === null) return null;
  // Whoever approves a changed text wants it to go from then on.
  const isChanged = delivery.contributors.length > 0;
  const word = isChanged && delivery.approved ? delivery.reviews.at(-1) : null;
  // What a person wants can still have to wait for its main post.
  return Math.max(
    ...[own, word?.at].map((time) => (time ? Date.parse(time) : 0)),
    first ?? 0,
  );
}

/** By the post's time, or for what needs the main post's link, by that. */
function firstDue(
  state: State,
  place: Destination,
  rowOf: (channelId: string) => Row | undefined,
  moduleOf: ModuleOf,
): number | null {
  // Publishing can have begun two hours after the time that people chose.
  const start = state.schedule?.slotAt ?? state.publishingStartedAt;
  if (start == null) return null;
  const delay = place.delayMinutes * MINUTE;
  const planned = Date.parse(start) + delay;
  if (!needsLink(state, moduleOf, place)) return planned;
  const role = state.destinations.find((one) => one.role === "MAIN");
  const main = state.deliveries.find(
    ({ channelId }) => channelId === role?.channelId,
  );
  if (main?.status !== "SENT" || !main.url) return null;
  // By hand it is out once somebody says so, also if its row doesn't have that.
  const isByHand = moduleOf(main.channelId)?.delivery.kind === "handoff";
  const mainPlanned = isByHand
    ? Date.parse(main.at)
    : Date.parse(start) + role!.delayMinutes * MINUTE;
  const since = outSince(mainPlanned, rowOf(main.channelId));
  // A copy that only has a {link} in its text has its delay from the start.
  return waitsForLink(place, moduleOf)
    ? since + delay
    : Math.max(planned, since);
}
