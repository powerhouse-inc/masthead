/** Checks that more than one module makes. */
import type { SourceOf } from "document-model";
import type { PostState } from "../definition.js";
import { Frozen, NotSetUp, WrongStatus } from "../errors.js";

export type State = SourceOf<typeof PostState>;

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

export const isBlank = (text: string | null | undefined) =>
  text == null || text.trim() === "";
