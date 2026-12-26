/** Who gets a post by email, which nobody can take back. */
import type { PostState } from "./newsroom.js";
import { inSentence } from "./places.js";
import type { Room } from "./room.js";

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
