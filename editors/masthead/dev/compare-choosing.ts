/**
 * Compares the places that the app offers for a post with what the documents
 * and the check before a review say of them. Part of `lib/same-rules.test.ts`.
 */
import { expect } from "vitest";
import { Post } from "../../../document-models/post/index.js";
import type { StoredPost } from "../lib/memory-posts.js";
import type { DestinationChoice } from "../lib/newsroom.js";
import {
  mainOffers,
  offers,
  settled,
  withMain,
  withPlace,
} from "../lib/picking.js";
import { goesTo } from "../lib/picking-words.js";
import type { Room } from "../lib/room.js";
import { after, iso, stateOf, type RealServer } from "./real-server.js";
import { problems } from "../../../lib/compose.js";

/** What has nothing to do with the text, which isn't written yet. */
const OF_PLACES = [
  "channel-gone",
  "channel-off",
  "channel-disconnected",
  "role-not-offered",
  "main-without-link",
];

export function compareChoosing(
  stored: StoredPost,
  { moduleOf, works }: RealServer,
  room: Room,
  now: number,
) {
  const { channels } = room.publication;
  const by = { id: room.me.id };
  const channelOf = (id: string) => {
    const channel = channels.find((one) => one.id === id);
    if (!channel) return undefined;
    const connected = channel.connectionState === "CONNECTED";
    return { enabled: channel.enabled, connected };
  };
  /** The places that couldn't get the post, or null if the document refuses. */
  const refused = (destinations: DestinationChoice[]) => {
    const start = {
      ...stateOf(stored),
      status: "DRAFT" as const,
      destinations: [],
    };
    const document = {
      ...stored.document,
      state: { ...stored.document.state, global: start },
    };
    const at = iso(now);
    const next = after(
      { ...stored, document },
      Post.actions.setDestinations({ destinations, by, at }),
    );
    return (
      next &&
      problems(stateOf(next), moduleOf, channelOf)
        .filter(({ code }) => OF_PLACES.includes(code))
        .map(({ channelId }) => channelId)
    );
  };

  const { places } = settled(
    stateOf(stored).destinations.map(({ channelId, role, delayMinutes }) => ({
      channelId,
      role,
      delayMinutes,
    })),
    room,
  );
  const broken = places
    .map(({ channelId }) => channelId)
    .filter((id) => !works(id));
  expect(refused(places)).toEqual(broken);

  // Whatever is offered works, and adds nothing that doesn't.
  const offered = offers(places, room);
  for (const { channelId } of offered) {
    expect(works(channelId), channelId).toBe(true);
    expect(refused(withPlace(places, channelId, room))).toEqual(broken);
  }
  const mains = mainOffers(places, room);
  const main = places.find(({ role }) => role === "MAIN")?.channelId;
  for (const { channelId } of mains) {
    if (channelId === main) continue;
    const next = withMain(places, channelId, room).places;
    const still = next.filter((one) => !works(one.channelId));
    expect(works(channelId), channelId).toBe(true);
    expect(refused(next)).toEqual(still.map((one) => one.channelId));
  }
  // And whatever works is offered, unless it needs a main place first.
  for (const { id } of channels) {
    if (!works(id) || places.some((one) => one.channelId === id)) continue;
    const roles = moduleOf(id)?.content.roles ?? [];
    const isOffered = [...offered, ...mains].some(
      (one) => one.channelId === id,
    );
    expect(isOffered || !roles.some((role) => /MAIN|POST/.test(role)), id).toBe(
      true,
    );
  }

  if (places.length === 0) return;
  const said = goesTo(places, now, room);
  for (const channelId of broken) {
    expect(said).toContain(`${room.channelName(channelId)} gets nothing`);
  }
  if (broken.length === 0) expect(said).not.toContain("gets nothing");
}
