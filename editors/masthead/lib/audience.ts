/** Who gets a post by email, which nobody can take back. */
import type { PostState } from "./newsroom.js";
import { inSentence } from "./places.js";
import type { Room } from "./room.js";
import { isApproved, slotOf } from "./standing.js";

export interface Audience {
  name: string;
  /** Such as `1,204 people`, as the connection says. */
  people: string | null;
}

/** The newsletters among its places, which can't be taken back once sent. */
export const audiencesOf = (state: PostState, room: Room): Audience[] =>
  state.destinations
    .filter(({ channelId }) => room.moduleOf(channelId)?.content.audience)
    .map(({ channelId }) => ({
      name: inSentence(channelId, room),
      people: room.channel(channelId)?.accountLabel ?? null,
    }));

export const audienceSays = (audiences: readonly Audience[]): string =>
  audiences
    .map(({ name, people }) =>
      people
        ? `${name} sends it by email to ${people}.`
        : `${name} sends it by email to everybody who subscribed.`,
    )
    .join(" ");

/** What to ask before an email goes out by itself, or null if none does. */
export interface InboxQuestion {
  title: string;
  says: string[];
  yes: string;
}

const NEVER_BACK = "An email can’t be taken back.";

/**
 * Before an approval, or before a slot at `at`: for a newsletter, these are the
 * last steps that a person takes. Without a slot nothing goes out yet, and what
 * isn't approved asks at its approval.
 */
export function inboxQuestion(
  state: PostState,
  room: Room,
  now: number,
  step:
    | { is: "approve" }
    | { is: "plan"; at: number }
    /** One place, whose text was changed on its way. */
    | { is: "place"; channelId: string },
): InboxQuestion | null {
  const destinations = state.destinations.filter(
    ({ channelId }) => step.is !== "place" || channelId === step.channelId,
  );
  const audiences = audiencesOf({ ...state, destinations }, room);
  if (audiences.length === 0) return null;
  const title = "This goes to people’s inboxes";
  const who = `${audienceSays(audiences)} ${NEVER_BACK}`;
  if (step.is === "approve") {
    const at = slotOf(state);
    if (at === null) return null;
    const when = `Once everybody it takes has approved it, it goes out ${room.times.whenAt(at, now)}.`;
    return { title, says: [who, when], yes: "Approve it" };
  }
  if (step.is === "place") {
    const when = "Once everybody it takes has approved it, it goes out.";
    return { title, says: [who, when], yes: "Approve it" };
  }
  if (!isApproved(state, room.rules)) return null;
  const when = `“${titleIn(state)}” is approved, so it goes out ${room.times.whenAt(step.at, now)} by itself.`;
  return { title, says: [who, when], yes: "Yes, send it then" };
}

const titleIn = ({ title }: PostState) => title.trim() || "Untitled post";
