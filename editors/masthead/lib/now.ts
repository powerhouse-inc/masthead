/**
 * Whether a post can go out at once. The page asks it before it offers "Now",
 * and the newsroom before it does it, so nothing is offered that is refused.
 */
import type { ReviewRules } from "../../../document-models/post/approval.js";
import {
  blocking,
  problems,
  type ChannelOf,
  type Problem,
  type ProblemCode,
} from "../../../lib/compose.js";
import type { ModuleOf } from "../../../lib/deliveries.js";
import { problemsIn } from "./channel-state.js";
import type { PostState } from "./newsroom.js";
import type { Room } from "./room.js";
import { isApproved } from "./standing.js";

/** What the whole post lacks, wherever it was noticed. */
export const isOfPost = (code: ProblemCode) =>
  code === "title-missing" || code === "address-missing";

/** A problem in a sentence of its own, away from the place it is about. */
export function problemSays(
  { channelId, code, message }: Pick<Problem, "channelId" | "code" | "message">,
  channelName: (channelId: string) => string,
): string {
  if (channelId === null || isOfPost(code)) return message;
  const name = channelName(channelId);
  if (message.startsWith("This channel ")) {
    return message.replace("This channel", name);
  }
  return message.startsWith(name) ? message : `${name}: ${message}`;
}

/** For a newsroom, which has the rules and the channels in another form. */
export const whyNotNowIn = (
  state: PostState,
  rules: ReviewRules,
  moduleOf: ModuleOf,
  channelOf: ChannelOf,
  channelName: (channelId: string) => string,
): string | null =>
  whyNot(state, rules, problems(state, moduleOf, channelOf), channelName);

function whyNot(
  state: PostState,
  rules: ReviewRules,
  found: readonly Problem[],
  channelName: (channelId: string) => string,
): string | null {
  if (!isApproved(state, rules)) return "Only an approved post can go out now.";
  const first = blocking(found).at(0);
  return first ? problemSays(first, channelName) : null;
}

/** Why it can't, or null if it can. */
export const whyNotNow = (state: PostState, room: Room): string | null =>
  whyNot(state, room.rules, problemsIn(state, room), room.channelName);
