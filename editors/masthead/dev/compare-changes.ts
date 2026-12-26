/**
 * Compares what the app says that a change to the publication does to a post
 * with what the server does before and after it: a channel that goes, other
 * review rules, and members with other roles. Part of `lib/same-rules.test.ts`.
 */
import { expect } from "vitest";
import { Post } from "../../../document-models/post/index.js";
import { after, changes } from "../lib/after.js";
import { placesLost, verdictsChanged } from "../lib/consequences.js";
import { asDoc, played, type StoredPost } from "../lib/memory-posts.js";
import { inSentence } from "../lib/places.js";
import type { Room } from "../lib/room.js";
import { MINUTE } from "../lib/time.js";
import { sampleModules } from "./modules.js";
import type { Dice } from "./random-newsroom.js";
import { iso, isPending, realServer, stateOf } from "./real-server.js";

const PLANNED = ["IDEA", "DRAFT", "IN_REVIEW", "CHANGES_REQUESTED", "APPROVED"];

/** What has to happen often enough for the comparison to mean something. */
export const changed = {
  lost: 0,
  lostAll: 0,
  lostOnItsWay: 0,
  notApproved: 0,
  approvedAgain: 0,
  noHelp: 0,
};

export function compareChanges(
  stored: StoredPost,
  /** Its own, or it would change what the others compare. */
  dice: Dice,
  room: Room,
  now: number,
) {
  const state = stateOf(stored);
  const isPlanned = PLANNED.includes(state.status);
  if (!isPlanned && state.status !== "PUBLISHING") return;
  // With a slot that is still to come, so that every planned post has one.
  const at = isPlanned ? now + MINUTE : now;
  const by = { id: room.me.id };
  const post = isPlanned
    ? played(
        stored,
        Post.actions.schedule({ slotAt: iso(at), by, at: iso(now) }),
      )
    : stored;
  const { destinations } = state;
  if (destinations.length === 0) return;
  // On their way, posts are rare and differ in every place.
  const places = isPlanned ? [dice.pick(destinations)] : destinations;
  for (const { channelId } of places) {
    compareChannel(post, channelId, dice, room, at);
  }
  if (isPlanned) compareRules(post, dice, room, at);
}

const tried = (room: Room, step: Parameters<typeof after>[1]) =>
  after(
    {
      publication: { id: "p", state: room.publication },
      me: room.me,
      modules: sampleModules,
    },
    step,
  );

function compareChannel(
  post: StoredPost,
  id: string,
  dice: Dice,
  room: Room,
  at: number,
) {
  const { destinations, status } = stateOf(post);
  const end = tried(
    room,
    dice.pick([
      changes.setChannelEnabled({ id, enabled: false }),
      changes.setChannelConnection({ id, state: "DISCONNECTED" }),
      changes.removeChannel({ id }),
    ]),
  );
  // Such as the blog, which can't be removed.
  if (!end.ok) return;
  const [was, is] = [room, end.room].map(({ publication }) =>
    realServer(publication, sampleModules),
  );
  const isOnItsWay = status === "PUBLISHING";
  const started = isOnItsWay ? post : was.started(post, at);
  // One that isn't approved goes nowhere anyway. Its lines say "would".
  if (started === null) return;
  const before = was.sending(started, at);
  const later = is.sending(started, at);
  const lines = placesLost([asDoc(post)], room, end.room, id, at);
  const line = lines.at(0);
  const { deliveries } = stateOf(post);
  const stands = (channelId: string | undefined) =>
    deliveries.find((one) => one.channelId === channelId)?.status;
  const lost = [...before].filter(
    ([place, when]) =>
      when !== "never" &&
      later.get(place) === "never" &&
      // What is settled there already stays as it is.
      (!isOnItsWay || isPending(stateOf(post), place)),
  );
  // A person still has to do something there, and couldn't any more.
  const isGone = !end.room.channel(id);
  const NEEDY = ["FAILED", "UNCLEAR", "NEEDS_APPROVAL"];
  const isStopped = NEEDY.includes(stands(id) ?? "");
  if (isStopped || (stands(id) === "NEEDS_ACTION" && isGone)) {
    expect(line?.text, `${id} is ${stands(id)}`).toMatch(
      /couldn’t|Nobody could/,
    );
    for (const [place] of lost) {
      expect(line?.text).toContain(room.channelName(place));
    }
    changed.noHelp++;
    return;
  }
  // Somebody may still send the main place again, and then this one follows. Or
  // it went out without a link, and the app says for a day that one may come.
  const main = destinations.find(({ role }) => role === "MAIN")?.channelId;
  const mayFollow =
    isPending(stateOf(post), id) &&
    !was.hopeless(stateOf(post), at).includes(id) &&
    [...NEEDY, "SENT"].includes(stands(main) ?? "");
  if (lost.length > 0 || !mayFollow) {
    expect(line !== undefined, `${id} is told to be lost`).toBe(
      lost.length > 0,
    );
  }
  if (!line || lost.length === 0) return;
  const isAll = [...later.values()].every((when) => when === "never");
  expect(line.text.startsWith("Nothing of it goes out"), line.text).toBe(
    isAll && !isOnItsWay,
  );
  for (const [place] of lost) {
    if (isAll && !isOnItsWay && place === id) continue;
    expect(line.text.toLowerCase()).toContain(
      inSentence(place, room).toLowerCase(),
    );
  }
  changed[isOnItsWay ? "lostOnItsWay" : isAll ? "lostAll" : "lost"]++;
}

function compareRules(post: StoredPost, dice: Dice, room: Room, at: number) {
  const { members, allowSelfApproval } = room.publication;
  const { id } = dice.pick(members);
  const end = tried(
    room,
    dice.pick([
      changes.setReviewRules({
        requiredApprovals: dice.pick([1, 2, 3]),
        allowSelfApproval: !allowSelfApproval,
      }),
      changes.setMemberRole({
        id,
        role: dice.pick(["AUTHOR", "EDITOR"] as const),
      }),
      changes.removeMember({ id }),
    ]),
  );
  // The last admin stays.
  if (!end.ok) return;
  const [was, is] = [room, end.room].map(
    ({ publication }) =>
      realServer(publication, sampleModules).started(post, at) !== null,
  );
  const line = verdictsChanged([asDoc(post)], room, end.room).at(0);
  const says = line?.text ?? "";
  expect(says.startsWith("Isn’t approved any more"), says).toBe(was && !is);
  expect(says.startsWith("Counts as approved"), says).toBe(!was && is);
  if (was && !is) changed.notApproved++;
  if (!was && is) changed.approvedAgain++;
}
