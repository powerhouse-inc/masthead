/** What the API checks before a post is changed, for the store in memory. */
import { blocking, problems } from "../../../lib/compose.js";
import { Failed, fail } from "./memory-actions.js";
import type { Memory } from "./memory-newsroom.js";
import type { DestinationChoice, PostDoc, PostState } from "./newsroom.js";
import { titleOf } from "./standing.js";

/** Nothing may stand in the way of a review. */
export function assertReady(
  memory: Memory,
  { state }: PostDoc,
  /** Only this one place, whose text was changed on its way. */
  channelId?: string,
) {
  const found = blocking(
    problems(state, memory.moduleOf, memory.channelState),
  ).filter((one) => channelId === undefined || one.channelId === channelId);
  const hasMain = state.destinations.some(({ role }) => role === "MAIN");
  if (hasMain && !state.slug && channelId === undefined) {
    throw fail("REFUSED", "Give the post an address first, such as the-daily.");
  }
  if (found.length > 0) {
    const message = "This post isn’t ready yet.";
    throw new Failed({ code: "PROBLEMS", message, problems: found });
  }
}

/** The place has to be a channel, with a role that its module offers. */
export function assertPlace(
  memory: Memory,
  state: PostState,
  channelId: string,
) {
  const found = problems(state, memory.moduleOf, memory.channelState).find(
    (problem) =>
      problem.channelId === channelId &&
      (problem.code === "channel-gone" || problem.code === "role-not-offered"),
  );
  if (found) throw fail("INVALID", found.message);
}

/** The same for all places that a post is to have. */
export function assertPlaces(
  memory: Memory,
  state: PostState,
  choices: readonly DestinationChoice[],
) {
  const destinations = choices.map((choice) => ({
    ...choice,
    text: choice.text ?? null,
    mediaId: choice.mediaId ?? null,
    withoutMedia: choice.withoutMedia ?? false,
  }));
  for (const { channelId } of destinations) {
    assertPlace(memory, { ...state, destinations }, channelId);
  }
}

/** An address on the blog belongs to one post. */
export function assertSlugIsFree(
  memory: Memory,
  slug: string | null | undefined,
  postId: string,
) {
  const other = memory
    .posts()
    .find(({ id, state }) => id !== postId && slug && state.slug === slug);
  if (other) {
    throw fail(
      "REFUSED",
      `“${titleOf(other)}” has this address already. Choose another one.`,
    );
  }
}
