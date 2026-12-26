/**
 * Compares what the Composer offers with what the documents take: whose turn it
 * is, what stands in the way of a review and of an approval, and another main
 * place with its way back. Part of `lib/same-rules.test.ts`.
 */
import { expect } from "vitest";
import { approvalState } from "../../../document-models/post/approval.js";
import { Post } from "../../../document-models/post/index.js";
import { blocking, problems } from "../../../lib/compose.js";
import { can } from "../../../lib/roles.js";
import { inboxQuestion } from "../lib/audience.js";
import { verdict, type StoredPost } from "../lib/memory-posts.js";
import type { Room } from "../lib/room.js";
import {
  beforeReview,
  mayAsk,
  whyNotMine,
  whyNotReady,
} from "../lib/verdicts.js";
import { allProblems } from "../views/composer/advice.js";
import { mainBack, mainsFor, withMain } from "../views/composer/placement.js";
import { obstaclesOf, stepOf } from "../views/composer/step.js";
import { after, iso, stateOf, type RealServer } from "./real-server.js";

/** How often each of these came about. */
export const seenInComposer = {
  judged: 0,
  asked: 0,
  "up to me": 0,
  "up to others": 0,
  "not ready": 0,
  ready: 0,
  "another main place": 0,
};

export function compareComposer(
  stored: StoredPost,
  { moduleOf, rules }: RealServer,
  room: Room,
  now: number,
) {
  const state = stateOf(stored);
  const by = { id: room.me.id };
  const channelOf = (id: string) => {
    const channel = room.publication.channels.find((one) => one.id === id);
    if (!channel) return undefined;
    const { enabled, connectionState, settings } = channel;
    return { enabled, connected: connectionState === "CONNECTED", settings };
  };
  const isReviewer = can(room.me.role, "review", false);
  const on = { by, at: iso(now), rules };

  // Who is asked for a yes has one to give, and everybody who reviews a no.
  if (state.status === "IN_REVIEW") {
    const isMine = whyNotMine(state, room) === null;
    expect(stepOf(state, room), "whose turn it is").toBe(
      isMine ? "judge" : "wait",
    );
    if (isMine) {
      seenInComposer.judged++;
      expect(after(stored, verdict(on)), "a yes").not.toBeNull();
    }
  }
  const no = after(stored, verdict({ ...on, comment: "Not like that." }));
  expect(mayAsk(state, room), "a no").toBe(isReviewer && no !== null);
  if (no !== null) seenInComposer.asked++;

  // Before a review, it says whether one's own yes will be enough.
  const asked = after(stored, Post.actions.submit(on));
  if (asked !== null && state.contributors.length > 0) {
    const yes = after(asked, verdict(on));
    const isEnough = yes !== null && stateOf(yes).status === "APPROVED";
    const { isUpToMe, says } = beforeReview(state, room);
    expect(isUpToMe, says).toBe(isEnough);
    seenInComposer[isUpToMe ? "up to me" : "up to others"]++;
  }

  // What the page lists is what the server would refuse.
  const isWhole = !["PUBLISHING", "PUBLISHED", "ARCHIVED"].includes(
    state.status,
  );
  if (isWhole) {
    const hasMain = state.destinations.some(({ role }) => role === "MAIN");
    const isStopped =
      blocking(problems(state, moduleOf, channelOf)).length > 0 ||
      (hasMain && !state.slug);
    const listed = obstaclesOf(state, allProblems(state, room), room);
    expect(listed.length > 0, "what stands in the way").toBe(isStopped);
    expect(whyNotReady(state, room) !== null, "why it can't go out").toBe(
      isStopped,
    );
    seenInComposer[isStopped ? "not ready" : "ready"]++;
  }

  // An email is asked about if it goes out without anybody else.
  const at = now + 86_400_000;
  const question = inboxQuestion(state, room, now, { is: "plan", at });
  const isLetter = state.destinations.some(
    ({ channelId }) => moduleOf(channelId)?.content.audience,
  );
  expect(question !== null, "the question before an email").toBe(
    isLetter &&
      state.status === "APPROVED" &&
      approvalState(state, rules).approved,
  );

  // Another main place is one that the document takes, and so is the way back.
  const other = mainsFor(state, room).find(({ why }) => why === null);
  if (!isWhole || !other) return;
  const set = (from: StoredPost, destinations: ReturnType<typeof mainBack>) =>
    after(
      from,
      Post.actions.setDestinations({ destinations, by, at: iso(now) }),
    );
  const changed = set(stored, withMain(state, other.channelId, room)!);
  expect(changed, "another main place").not.toBeNull();
  seenInComposer["another main place"]++;
  const next = stateOf(changed!);
  expect(next.destinations.find(({ role }) => role === "MAIN")?.channelId).toBe(
    other.channelId,
  );
  const back = set(
    changed!,
    mainBack(state, next.destinations, other.channelId),
  );
  expect(back, "the way back").not.toBeNull();
  const shown = ({ destinations }: typeof state) =>
    destinations
      .map(({ channelId, role, text }) => `${channelId} ${role} ${text}`)
      .toSorted();
  expect(shown(stateOf(back!)), "the way back").toEqual(shown(state));
}
