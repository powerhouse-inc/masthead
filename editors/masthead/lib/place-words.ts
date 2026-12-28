/**
 * What has become of a place on its way, and what to do about it: the same words
 * on the Desk, in the post, on the Board and in the Calendar. `docs/words.md` has
 * them, too. "Failed" is said only once it is certain that nothing arrived, and
 * the server knows that. Anything else may be out.
 */
import type { Delivery } from "./newsroom.js";
import { inSentence } from "./places.js";
import type { Room } from "./room.js";

type Place = Pick<Delivery, "channelId" | "status">;

export const isByHand = (channelId: string, room: Room): boolean =>
  room.moduleOf(channelId)?.delivery.kind === "handoff";

/** Beside its name, in a few words. */
export function placeWord({ channelId, status }: Place, room: Room): string {
  switch (status) {
    case "SENT":
      return "Out";
    case "SENDING":
      return "Going out";
    case "SKIPPED":
      return "Left out";
    case "FAILED":
      return "Failed";
    case "UNCLEAR":
      return "May be out";
    case "NEEDS_ACTION":
      return isByHand(channelId, room) ? "Publish it there" : "Needs its link";
    case "NEEDS_APPROVAL":
      return "Needs an approval";
    case "WAITING":
    case "QUEUED":
      return "Waits";
  }
}

/** The next step with its name, or null if nobody has to do anything. */
export function placeToDo(
  { channelId, status }: Place,
  room: Room,
): string | null {
  const name = room.channelName(channelId);
  switch (status) {
    case "FAILED":
      return `${name} failed`;
    case "UNCLEAR":
      return `Look if it is on ${inSentence(channelId, room)}`;
    case "NEEDS_ACTION":
      return isByHand(channelId, room)
        ? `Publish it on ${name}`
        : `Paste the link from ${name}`;
    case "NEEDS_APPROVAL":
      return `${name} needs an approval`;
    default:
      return null;
  }
}
