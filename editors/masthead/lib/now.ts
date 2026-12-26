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
} from "../../../lib/compose.js";
import type { ModuleOf } from "../../../lib/deliveries.js";
import { channelStateIn } from "./channel-state.js";
import type { PostState } from "./newsroom.js";
import type { Room } from "./room.js";
import { isApproved } from "./standing.js";

/** A problem in a sentence of its own, away from the place it is about. */
export function problemSays(
  { channelId, message }: Pick<Problem, "channelId" | "message">,
  channelName: (channelId: string) => string,
): string {
  if (channelId === null) return message;
  const name = channelName(channelId);
  if (message.startsWith("This channel ")) {
    return message.replace("This channel", name);
  }
  return message.startsWith(name) ? message : `${name}: ${message}`;
}

/** For a newsroom, which has the rules and the channels in another form. */
export function whyNotNowIn(
  state: PostState,
  rules: ReviewRules,
  moduleOf: ModuleOf,
  channelOf: ChannelOf,
  channelName: (channelId: string) => string,
): string | null {
  if (!isApproved(state, rules)) return "Only an approved post can go out now.";
  const [first] = blocking(problems(state, moduleOf, channelOf)) as (
    | Problem
    | undefined
  )[];
  return first ? problemSays(first, channelName) : null;
}

/** Why it can't, or null if it can. */
export const whyNotNow = (state: PostState, room: Room): string | null =>
  whyNotNowIn(
    state,
    room.rules,
    room.moduleOf,
    channelStateIn(room),
    room.channelName,
  );
