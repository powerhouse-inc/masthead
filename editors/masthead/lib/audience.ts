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
    | { is: "place"; channelId: string }
    /** One place once more. `mayBeThere`: nobody knows how the first try ended. */
    | { is: "again"; channelId: string; mayBeThere: boolean },
): InboxQuestion | null {
  const destinations = state.destinations.filter(
    ({ channelId }) => !("channelId" in step) || channelId === step.channelId,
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
  if (step.is === "again") {
    const twice =
      "Nobody knows if the first one has arrived. If it has, everybody gets it twice.";
    const says = [who, step.mayBeThere ? twice : "It goes out at once."];
    return { title, says, yes: "Send it again" };
  }
  if (!isApproved(state, room.rules)) return null;
  const when = `“${titleIn(state)}” is approved, so it goes out ${room.times.whenAt(step.at, now)} by itself.`;
  return { title, says: [who, when], yes: "Yes, send it then" };
}

/**
 * Whether somebody wants the email. `question` looks at the post and its slot
 * each time that it is called: a colleague can change both before the press, and
 * while the person thinks. Then it is another question.
 */
export async function isEmailWanted(
  ask: (question: InboxQuestion) => Promise<boolean>,
  question: () => InboxQuestion | null,
): Promise<boolean> {
  let answered: string | null = null;
  for (;;) {
    const now = question();
    if (now === null || now.says.join() === answered) return true;
    if (!(await ask(now))) return false;
    answered = now.says.join();
  }
}

const titleIn = ({ title }: PostState) => title.trim() || "Untitled post";
