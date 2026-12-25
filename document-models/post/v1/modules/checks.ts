/** Checks that more than one module makes. */
import type { SourceOf } from "document-model";
import type { PostState } from "../definition.js";
import {
  DestinationNeeded,
  Frozen,
  LinkNotFilled,
  NotSetUp,
  OtherText,
  TextNeeded,
  TitleNeeded,
  WrongStatus,
} from "../errors.js";

export type State = SourceOf<typeof PostState>;
type DestinationRole = State["destinations"][number]["role"];

/** Every operation except `setUp` needs a post that is set up. */
export function assertSetUp(state: State) {
  if (state.publicationId === null) {
    throw new NotSetUp("The post has not been set up.");
  }
}

/** For the steps of the workflow, each of which starts from certain statuses. */
export function assertStatus(state: State, ...allowed: State["status"][]) {
  assertSetUp(state);
  if (!allowed.includes(state.status)) {
    throw new WrongStatus(
      `The post is ${state.status}, not ${allowed.join(" or ")}.`,
    );
  }
}

/** Content, media, destinations and schedule are fixed once publishing starts. */
export function assertNotFrozen(state: State) {
  assertSetUp(state);
  if (["PUBLISHING", "PUBLISHED", "ARCHIVED"].includes(state.status)) {
    throw new Frozen(`The post is ${state.status}, so this can't change.`);
  }
}

/** For steps that are about exactly the text that somebody read. */
export function assertSameText(read: string, current: string) {
  if (read !== current) {
    throw new OtherText("The text changed since you read it.");
  }
}

export const isBlank = (text: string | null | undefined) =>
  text == null || text.trim() === "";

/** Whether the body or a destination has any text. */
export const hasText = (state: State) =>
  !isBlank(state.body) ||
  state.destinations.some((destination) => !isBlank(destination.text));

/** Refuses `{link}` in a text that no link is filled into. */
export function assertLinkFilled(role: DestinationRole, text: string) {
  if ((role === "MAIN" || role === "POST") && text.includes("{link}")) {
    throw new LinkNotFilled("There is no link to put in place of {link}.");
  }
}

/** What a post needs before others review it, and before it goes out. */
export function assertComplete(state: State) {
  if (state.destinations.length === 0) {
    throw new DestinationNeeded("Choose where the post goes.");
  }
  if (!hasText(state)) throw new TextNeeded("The post has no text.");
  if (
    isBlank(state.title) &&
    state.destinations.some(({ role }) => role === "MAIN" || role === "COPY")
  ) {
    throw new TitleNeeded("A post with a main place needs a title.");
  }
  for (const { role, text } of state.destinations) {
    assertLinkFilled(role, text ?? state.body);
  }
}
