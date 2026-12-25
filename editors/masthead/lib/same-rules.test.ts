/**
 * What the app says of a post has to be what the documents, `approval.ts` and
 * `lib/deliveries.ts` make of it. This compares the two in newsrooms where
 * anything may have happened, after every single thing that happens.
 *
 * It has a server of its own that knows nothing of the app's reading. If it
 * fails, the message names the seed; `randomNewsroom(seed)` gives the same
 * newsroom again.
 */
import { describe, expect, it } from "vitest";
import {
  approvalState,
  destinationApprovalState,
  type ReviewRules,
} from "../../../document-models/post/approval.js";
import { fingerprint } from "../../../document-models/post/fingerprint.js";
import { Post } from "../../../document-models/post/index.js";
import { blocking, problems } from "../../../lib/compose.js";
import {
  firstDeliveries,
  linkOverdue,
  releasable,
} from "../../../lib/deliveries.js";
import { can } from "../../../lib/roles.js";
import {
  randomNewsroom,
  wordsIn,
  type RandomNewsroom,
} from "../dev/random-newsroom.js";
import { liveWords } from "../shell/live.js";
import { coverageOf, hasNews, seesNews } from "./coverage.js";
import { ink } from "./ink.js";
import {
  asDoc,
  played,
  Refused,
  verdict,
  type StoredPost,
} from "./memory-posts.js";
import { needsOf, type Need } from "./needs.js";
import type { PostState } from "./newsroom.js";
import type { Room } from "./room.js";
import { routeOf } from "./route.js";
import { liveNow, runSheet, upcoming } from "./runsheet.js";
import { goesOut, isApproved, look, standing } from "./standing.js";
import { MINUTE } from "./time.js";
import {
  awaitsPlace,
  awaitsReviewBy,
  waitOf,
  waitsFor,
  wayOut,
} from "./waiting.js";

const { actions } = Post;
const SEEDS = 60;
const STEPS = 25;
/** Later than any delay. */
const NEVER = new Date("2099-01-01T00:00:00Z");

const iso = (at: number) => new Date(at).toISOString();
const stateOf = (stored: StoredPost) => stored.document.state.global;
const plain = ({ reviewers, ...rest }: ReviewRules) => ({
  ...rest,
  reviewers: [...reviewers],
});
/** The post after the step, or null if the document refuses it. */
function after(stored: StoredPost, step: Parameters<typeof played>[1]) {
  try {
    return played(stored, step);
  } catch (error) {
    if (error instanceof Refused) return null;
    throw error;
  }
}

// ── what the server would do ──────────────────────────────────────────────

const works = (channelId: string, room: Room) => {
  const channel = room.channel(channelId);
  return channel?.enabled === true && channel.connectionState === "CONNECTED";
};

/** Those whose text or role doesn't fit, by the check before each review. */
const unfit = (state: PostState, room: Room) =>
  blocking(
    problems(state, room.moduleOf, () => ({ enabled: true, connected: true })),
  )
    // `works` knows of those.
    .filter(({ code }) => code !== "channel-gone")
    .map(({ channelId }) => channelId);

const started = (stored: StoredPost, room: Room, at: number) =>
  after(stored, (state) =>
    actions.startPublishing({
      deliveries: firstDeliveries(state.destinations, room.moduleOf),
      contentHash: fingerprint(state),
      rules: plain(room.rules),
      at: iso(at),
    }),
  );

type Sent = number | "once there is a link" | "never";

/** When each place gets the post, if the server looks every minute from `at`. */
function sending(from: StoredPost, room: Room, at: number): Map<string, Sent> {
  const sent = new Map<string, Sent>();
  let post = from;
  const { destinations } = stateOf(from);
  const bad = unfit(stateOf(from), room);
  const delays = new Set([0, ...destinations.map((one) => one.delayMinutes)]);
  for (const delay of [...delays].sort((one, other) => one - other)) {
    const now = at + delay * MINUTE;
    // A second time for what follows a main place that was sent just now.
    for (const time of [now, now]) {
      const due = releasable(stateOf(post), room.moduleOf, new Date(time));
      for (const channelId of due) {
        const byHand = room.moduleOf(channelId)?.delivery.kind === "handoff";
        const isSent = works(channelId, room) && !bad.includes(channelId);
        sent.set(channelId, isSent ? time : "never");
        const status = !isSent ? "FAILED" : byHand ? "NEEDS_ACTION" : "SENT";
        const url = `https://${channelId}.example/post`;
        post = played(
          post,
          actions.recordDelivery({
            channelId,
            status,
            attempts: 1,
            at: iso(time),
            ...(status === "SENT" ? { url } : {}),
            ...(status === "FAILED" ? { error: "No." } : {}),
          }),
        );
      }
    }
  }
  const main = destinations.find(({ role }) => role === "MAIN")?.channelId;
  const waitsForPerson = stateOf(post).deliveries.some(
    (one) => one.channelId === main && one.status === "NEEDS_ACTION",
  );
  for (const { channelId } of destinations) {
    if (sent.has(channelId)) continue;
    const mayStill =
      waitsForPerson && works(channelId, room) && !bad.includes(channelId);
    sent.set(channelId, mayStill ? "once there is a link" : "never");
  }
  return sent;
}

const PLANNED = ["IDEA", "DRAFT", "IN_REVIEW", "CHANGES_REQUESTED", "APPROVED"];
const isPlanned = ({ status }: PostState) => PLANNED.includes(status);

// ── what has to be the same ───────────────────────────────────────────────

/** Sure or not, "approved", and the time of each place, before the slot. */
function comparePlanned(stored: StoredPost, room: Room, now: number) {
  const state = stateOf(stored);
  if (!isPlanned(state)) return;
  const slot = state.schedule ? Date.parse(state.schedule.slotAt) : null;
  const at = slot !== null && slot > now ? slot : now + MINUTE;
  const member = room.me.id;
  const doc = asDoc(stored);

  // With a slot that is still to come, whatever its own was.
  const later = played(
    stored,
    actions.schedule({ slotAt: iso(at), by: { id: member }, at: iso(now) }),
  );
  const begun = started(later, room, at);
  const isSet = state.destinations.length > 0;
  const isFit = unfit(state, room).length === 0;
  // An approved post that is incomplete can't start, and has to say so.
  if (isFit) expect(isApproved(state, room.rules)).toBe(begun !== null);
  const sent = begun ? sending(begun, room, at) : new Map<string, Sent>();
  const isSure = begun !== null && ![...sent.values()].includes("never");
  const looks = asDoc(later).state;
  expect(goesOut(looks, room)).toBe(isSure);
  if (isSet) {
    expect(look(looks, room, now).tone === "ink").toBe(isSure);
    if (state.status === "APPROVED") {
      expect(standing(looks, room).text === "Approved").toBe(isSure);
    }
    const [item] = runSheet([asDoc(later)], room);
    expect(item.isSure).toBe(isSure);
    if (isFit) expect(item.isApproved).toBe(begun !== null);
  }

  if (begun) {
    const route = routeOf(looks, at, room);
    for (const { channelId, at: due } of upcoming(asDoc(later), room)) {
      const result = sent.get(channelId);
      const name = room.channelName(channelId);
      const saysNo = new RegExp(
        `${name} gets nothing|${name} can’t get it|${name}[^.]* waits? for the link from`,
        "i",
      );
      expect(saysNo.test(route) || !room.channel(channelId), route).toBe(
        result === "never",
      );
      if (typeof result === "number") {
        expect(due).toBe(result);
        if (result === at) expect(route).toContain(room.times.clock(at));
      } else if (result !== "never") expect(due).toBeNull();
    }
    expect(route).not.toMatch(/would/i);
  } else if (isSet && isFit) {
    expect(routeOf(looks, at, room)).toMatch(/would/i);
  }

  // At its own slot, and after it.
  if (slot === null || slot > now || !isSet) return;
  const live = liveNow(runSheet([doc], room), [doc], now);
  const real = started(stored, room, now);
  if (isFit) expect(live !== null).toBe(real !== null);
  if (live && !real) expect(live.state).toBe("held");
  if (!live || !real) return;
  const all = [...sending(real, room, now).values()];
  expect(live.state === "held").toBe(all.includes("never"));
  expect(/any moment|In a moment/.test(liveWords(live, room, now))).toBe(
    live.state === "due",
  );
}

/** Each place of a post that is on its way, against the only gate there is. */
function compareSending(stored: StoredPost, room: Room, now: number) {
  const state = stateOf(stored);
  if (state.status !== "PUBLISHING") return;
  const doc = asDoc(stored);
  const at = (time: Date | number) =>
    releasable(state, room.moduleOf, new Date(time));
  const listed = upcoming(doc, room);
  const known = listed.filter((place) => place.at !== null);
  expect(known.map(({ channelId }) => channelId).sort()).toEqual(
    at(NEVER).sort(),
  );
  for (const { channelId, at: due } of known) {
    expect(at(due!)).toContain(channelId);
    if (due! > now) expect(at(due! - 1)).not.toContain(channelId);
  }
  const live = liveNow(runSheet([doc], room), [doc], now);
  const due = at(now);
  expect(live !== null).toBe(due.length > 0);
  if (live) {
    const isHeld = !live.item!.channels.every((id) => works(id, room));
    expect(live.state === "held").toBe(isHeld);
    const last = Math.max(
      ...state.deliveries
        .filter(({ channelId }) => live.item!.channels.includes(channelId))
        .map((delivery) => Date.parse(delivery.at)),
    );
    // Nothing is late that was queued only just now.
    if (now - last < MINUTE) expect(live.state).not.toBe("late");
  }
}

/** Black words, and whether what has changed is there to see. */
function compareWords(
  stored: StoredPost,
  newsroom: RandomNewsroom,
  room: Room,
) {
  const state = stateOf(stored);
  const doc = asDoc(stored);
  const coverage = coverageOf(doc, room);
  const { version, title, body, places } = coverage;
  if (state.publishingStartedAt == null) {
    const { requiredApprovals, allowSelfApproval, reviewers } = room.rules;
    const shown = [title, ...(body ? [body] : []), ...places];
    for (const part of shown) {
      const black = ink(part.text, part.approved)
        .filter(({ fresh }) => !fresh)
        .flatMap(({ text }) => wordsIn(text));
      for (const word of black) {
        const { by, approvedBy } = newsroom.words.get(word)!;
        const counts = [...approvedBy].filter(
          (id) => reviewers.includes(id) && (allowSelfApproval || id !== by),
        );
        expect(counts.length, word).toBeGreaterThanOrEqual(requiredApprovals);
      }
    }
    // The same text as the one that was approved.
    if (stored.approved?.contentRevision === state.contentRevision) {
      const { missing } = approvalState(state, room.rules);
      expect(version !== null).toBe(missing === 0);
    }
    if (isApproved(state, room.rules)) expect(hasNews(coverage)).toBe(false);
  }
  if (!version) return;
  const isOther = fingerprint(version) !== fingerprint(state);
  expect(hasNews(coverage)).toBe(isOther);
  const close = (text: string) => text.replace(/ +/g, " ").trim();
  const joinedUp = (from: typeof version) =>
    fingerprint({
      ...from,
      title: close(from.title),
      body: close(from.body),
      destinations: from.destinations.map((place) => ({
        ...place,
        text: place.text == null ? null : close(place.text),
      })),
    });
  if (joinedUp(version) !== joinedUp({ ...version, ...state })) {
    expect(seesNews(coverage)).toBe(true);
  }
}

/** Whom a post or a place waits for, by letting them approve it. */
function compareWaiting(
  stored: StoredPost,
  { dice }: RandomNewsroom,
  room: Room,
  now: number,
) {
  const state = stateOf(stored);
  const changed = state.deliveries.filter(
    ({ status }) => status === "NEEDS_APPROVAL",
  );
  const matters: (string | undefined)[] = [
    ...(state.status === "IN_REVIEW" ? [undefined] : []),
    ...changed.map(({ channelId }) => channelId),
  ];
  const rules = plain(room.rules);
  for (const channelId of matters) {
    const approve = (from: StoredPost, id: string) =>
      after(from, verdict({ by: { id }, at: iso(now), rules }, channelId));
    const isDone = (post: StoredPost) =>
      channelId === undefined
        ? stateOf(post).status === "APPROVED"
        : stateOf(post).deliveries.some(
            (one) => one.channelId === channelId && one.approved,
          );
    /** Whether it is approved once all of these have, in whatever order. */
    const isEnough = (ids: readonly string[]) => {
      let post = stored;
      let left = [...ids];
      while (left.length > 0) {
        const waiting = left;
        for (const id of waiting) {
          const next = approve(post, id);
          if (next === null) continue;
          if (isDone(next)) return true;
          post = next;
          left = left.filter((other) => other !== id);
        }
        // Nobody of those who are left may approve it.
        if (left.length === waiting.length) return false;
      }
      return false;
    };

    const wait = waitOf(state, rules, channelId);
    const names = waitsFor(state, room, channelId);
    if ("lacking" in wait) {
      expect(names).toBeNull();
      expect(isEnough(rules.reviewers)).toBe(false);
      expect(wayOut(state, rules, channelId).length).toBeGreaterThan(0);
    } else {
      const { needed, choice } = wait;
      expect(names).not.toBeNull();
      const { count, from } = choice ?? { count: 0, from: [] };
      for (let round = 0; round < (choice ? 3 : 1); round++) {
        const some = from
          .map((id) => ({ id, order: dice.upTo(1000) }))
          .sort((one, other) => one.order - other.order)
          .slice(0, count)
          .map(({ id }) => id);
        expect(isEnough([...needed, ...some]), names!).toBe(true);
      }
      if (choice) expect(count).toBeLessThan(from.length);
      for (const id of needed) {
        const others = rules.reviewers.filter((other) => other !== id);
        expect(isEnough(others), `${names} without ${id}`).toBe(false);
      }
    }

    // Who is asked can answer, and whoever isn't would change nothing.
    for (const { id } of room.publication.members) {
      const asks =
        channelId === undefined
          ? awaitsReviewBy(state, id, rules)
          : awaitsPlace(state, channelId, id, rules);
      const answered = approve(stored, id);
      if (asks) expect(answered, id).not.toBeNull();
      else if (answered) expect(isDone(answered), id).toBe(false);
    }
  }
}

/** The reasons for which a post stays here until somebody does something. */
function heldUpBy(stored: StoredPost, room: Room, now: number): string[] {
  const state = stateOf(stored);
  const { status, deliveries, destinations, missedAt } = state;
  if (status === "PUBLISHED" || status === "ARCHIVED") return [];
  const slot = state.schedule && Date.parse(state.schedule.slotAt);
  const pending = deliveries.filter(
    (one) => one.approved && ["WAITING", "QUEUED"].includes(one.status),
  );
  const isFit = unfit(state, room).length === 0;
  const isStricter =
    status === "APPROVED" && !approvalState(state, room.rules).approved;
  const goes =
    status === "APPROVED" && slot
      ? started(stored, room, Math.max(now, slot))
      : null;
  const main = destinations.find(({ role }) => role === "MAIN");
  const isOff = state.offBlogAt !== null && main?.channelId === "blog";
  const willGo = releasable(state, room.moduleOf, NEVER);
  return [
    ...(status === "IN_REVIEW" || status === "CHANGES_REQUESTED"
      ? [status]
      : []),
    ...(isStricter ? ["stricter rules"] : []),
    ...(missedAt ? ["missed"] : []),
    ...(status === "APPROVED" && !isStricter && isFit && slot && slot <= now
      ? started(stored, room, now)
        ? []
        : ["approved too late"]
      : []),
    ...deliveries
      .filter((one) =>
        ["UNCLEAR", "FAILED", "NEEDS_ACTION", "NEEDS_APPROVAL"].includes(
          one.status,
        ),
      )
      .map((one) => one.status),
    ...linkOverdue(state, room.moduleOf, new Date(now)).map(() => "no link"),
    ...(isOff && pending.some(({ channelId }) => !willGo.includes(channelId))
      ? ["off the blog"]
      : []),
    ...(status === "APPROVED" && !isStricter && !isFit ? ["the text"] : []),
    ...((goes ? destinations : pending).some(
      ({ channelId }) => !works(channelId, room),
    )
      ? ["a channel"]
      : []),
  ];
}

/** Whether somebody with this need may do what it asks for. */
function mayAnswer(need: Need, stored: StoredPost, room: Room, now: number) {
  const state = stateOf(stored);
  const { me } = room;
  const isOwn = state.author?.id === me.id;
  const may = (doing: Parameters<typeof can>[1]) => can(me.role, doing, isOwn);
  const by = { by: { id: me.id }, at: iso(now), rules: plain(room.rules) };
  switch (need.kind) {
    case "review":
      return after(stored, verdict(by)) !== null;
    case "review-place":
      return after(stored, verdict(by, need.channelId)) !== null;
    case "changes":
    case "unfit":
    case "unfinished":
      return may("editPost");
    case "reapprove":
      return may("submitPost");
    case "missed":
      return isOwn || may("schedule");
    case "no-way":
      return may("manageMembers") || may("editPost");
    case "reconnect":
      return may("schedule");
    case "alone":
      return may("manageSettings");
    default:
      return may("handleDelivery");
  }
}

/** Whatever is held up is told to somebody who can do something about it. */
function compareTold(
  stored: StoredPost,
  newsroom: RandomNewsroom,
  now: number,
) {
  const { members } = newsroom.publication();
  const told = members.flatMap(({ id }) => {
    const room = newsroom.roomOf(id);
    const needs = needsOf([asDoc(stored)], room, now);
    for (const need of needs) {
      expect(mayAnswer(need, stored, room, now), `${id}: ${need.kind}`).toBe(
        true,
      );
    }
    return needs.map(({ kind }) => kind);
  });
  const why = heldUpBy(stored, newsroom.roomOf(members[0].id), now);
  const KINDS: Record<string, Need["kind"][]> = {
    IN_REVIEW: ["review", "no-way", "alone"],
    CHANGES_REQUESTED: ["changes"],
    "stricter rules": ["reapprove"],
    missed: ["missed"],
    "approved too late": ["missed"],
    UNCLEAR: ["unclear"],
    FAILED: ["failed"],
    NEEDS_ACTION: ["handoff"],
    NEEDS_APPROVAL: ["review-place", "no-way", "alone"],
    "no link": [
      "no-link",
      "failed",
      "handoff",
      "unclear",
      "review-place",
      "no-way",
      "alone",
    ],
    "off the blog": ["no-link"],
    "a channel": ["reconnect"],
    "the text": ["unfit"],
  };
  for (const reason of why) {
    const isTold = KINDS[reason].some((kind) => told.includes(kind));
    expect(isTold, `${reason}, and told: ${told.join(", ")}`).toBe(true);
  }
}

describe("what the app says of a post is what the rules make of it", () => {
  it(`in ${SEEDS} random newsrooms`, () => {
    let seen = 0;
    for (let seed = 1; seed <= SEEDS; seed++) {
      const newsroom = randomNewsroom(seed);
      for (let step = 1; step <= STEPS; step++) {
        if (!newsroom.step()) continue;
        seen++;
        const stored = newsroom.post();
        const now = newsroom.now();
        const { members } = newsroom.publication();
        const room = newsroom.roomOf(newsroom.dice.pick(members).id);
        try {
          comparePlanned(stored, room, now);
          compareSending(stored, room, now);
          compareWords(stored, newsroom, room);
          compareWaiting(stored, newsroom, room, now);
          compareTold(stored, newsroom, now);
        } catch (error) {
          if (error instanceof Error) {
            error.message = `Seed ${seed}, step ${step}: ${error.message}`;
          }
          throw error;
        }
      }
    }
    // Enough of it was allowed for the comparison to mean something.
    expect(seen).toBeGreaterThan(SEEDS * STEPS * 0.5);
  }, 60_000);
});
