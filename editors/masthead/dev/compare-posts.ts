/**
 * Compares what the app says of a post with what the server would do with it:
 * whether, when and where it goes, and which of its words are approved.
 * Part of `lib/same-rules.test.ts`.
 */
import { expect } from "vitest";
import { approvalState } from "../../../document-models/post/approval.js";
import { fingerprint } from "../../../document-models/post/fingerprint.js";
import { Post } from "../../../document-models/post/index.js";
import { coverageOf, hasNews, seesNews } from "../lib/coverage.js";
import { missedBecause } from "../lib/happened.js";
import { ink } from "../lib/ink.js";
import { asDoc, played, type StoredPost } from "../lib/memory-posts.js";
import type { PostState } from "../lib/newsroom.js";
import { whyUnfit } from "../lib/places.js";
import type { Room } from "../lib/room.js";
import { routeOf } from "../lib/route.js";
import { liveNow, runSheet, upcoming } from "../lib/runsheet.js";
import { approvedSays, plannedSays, sentAgainSays } from "../lib/said.js";
import { goesOut, isApproved, look, standing } from "../lib/standing.js";
import { MINUTE } from "../lib/time.js";
import { whatIsNew } from "../lib/what-is-new.js";
import { liveWords, progressOf, restWords } from "../shell/live.js";
import { wordsIn, type RandomNewsroom } from "./random-newsroom.js";
import {
  iso,
  isPending,
  NEVER,
  stateOf,
  type RealServer,
  type Sent,
} from "./real-server.js";

const { actions } = Post;

/**
 * How often the rare things have happened that the app got wrong before. If the
 * seeds don't bring them any more, the comparison says nothing about them.
 */
export const seen = {
  refused: 0,
  withoutMain: 0,
  withoutApprover: 0,
  unfitOnItsWay: 0,
  withoutModule: 0,
  copyWithoutLink: 0,
  noDescription: 0,
  signInOnItsWay: 0,
  offTheBlog: 0,
  writerMayNot: 0,
  severalWays: 0,
  newInTabs: 0,
  onAnotherDay: 0,
};

/** A moment on the clocks there, by the browser's own reckoning. */
function momentIn(zone: string, at: number) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at);
  const of = (type: string) => parts.find((part) => part.type === type)!.value;
  return {
    zone,
    day: `${of("weekday")} ${of("day")} ${of("month")}`,
    clock: `${of("hour")}:${of("minute")}`,
  };
}

const PLANNED = ["IDEA", "DRAFT", "IN_REVIEW", "CHANGES_REQUESTED", "APPROVED"];
const isPlanned = ({ status }: PostState) => PLANNED.includes(status);

/** Sure or not, "approved", and the time of each place, before the slot. */
export function comparePlanned(
  stored: StoredPost,
  { rules, moduleOf, takes, started, sending }: RealServer,
  room: Room,
  now: number,
) {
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
  const planned = asDoc(later);
  const begun = started(later, at);
  const isYes =
    state.status === "APPROVED" && approvalState(state, rules).approved;
  expect(isApproved(state, room.rules)).toBe(isYes);
  const sent = begun ? sending(begun, at) : new Map<string, Sent>();
  const isSure = begun !== null && ![...sent.values()].includes("never");
  expect(goesOut(planned.state, room)).toBe(isSure);
  expect(look(planned.state, room, now).tone === "ink").toBe(isSure);
  const { text, urgent } = standing(planned.state, room);
  if (isYes) expect(text === "Approved" && !urgent, text).toBe(isSure);
  const item = runSheet([planned], room).at(0);
  expect(item?.isSure ?? false).toBe(isSure);
  expect(item?.isApproved ?? isYes).toBe(isYes);

  const route = routeOf(planned.state, at, room);
  const isSet = state.destinations.length > 0;
  if (isSet) expect(/would/i.test(route), route).toBe(!isYes);
  // Each place gets it, or the page says why not.
  for (const { channelId, at: due } of upcoming(planned, room)) {
    if (!begun) break;
    const result = sent.get(channelId);
    const name = room.channelName(channelId);
    const isCopy = state.destinations.some(
      (one) => one.channelId === channelId && one.role === "COPY",
    );
    if (isCopy && result === "never" && takes(state, channelId)) {
      seen.copyWithoutLink++;
    }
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
      const when = momentIn(room.publication.timezone ?? "UTC", result);
      const isLater = when.day !== momentIn(when.zone, at).day;
      if (isLater) seen.onAnotherDay++;
      // With its day, as soon as that isn't the one of the main post.
      const says = isLater ? `on ${when.day} at ${when.clock}` : when.clock;
      if (result > at) expect(route).toContain(says);
    } else if (result !== "never") expect(due).toBeNull();
  }
  // It is refused as a whole, so nothing of it goes anywhere.
  if (isYes && !begun) {
    seen.refused++;
    const says = [route, plannedSays(planned, room, now)];
    says.push(approvedSays("approved", planned, room, now));
    for (const sentence of says) {
      expect(sentence).not.toMatch(/goes out (at|today|tomorrow|on)|follow/i);
    }
    if (isSet) expect(route).toContain("Nothing of it goes out");
    if (state.missedAt) {
      expect(missedBecause(state, room)).toContain("will miss its next slot");
    }
  }
  if (begun && state.destinations.some((one) => !moduleOf(one.channelId))) {
    seen.withoutModule++;
  }
  const main = state.destinations.find(({ role }) => role === "MAIN");
  if (begun && main && !takes(state, main.channelId)) {
    if ([...sent.values()].some((one) => one !== "never")) seen.withoutMain++;
  }

  // At its own slot, and after it.
  if (slot === null || slot > now || !isSet) return;
  const live = liveNow(runSheet([doc], room), [doc], now);
  const real = started(stored, now);
  if (!real) {
    // Approved too late, or refused as a whole.
    if (live) expect(live.state).toBe("held");
    if (live) expect(liveWords(live, room, now)).toContain("Nothing of it");
    return;
  }
  const all = [...sending(real, now).values()];
  expect(live?.state === "held").toBe(all.includes("never"));
  expect(/any moment|In a moment/.test(liveWords(live!, room, now))).toBe(
    live!.state === "due",
  );
}

/** Each place of a post that is on its way, against the only gate there is. */
export function compareSending(
  stored: StoredPost,
  server: RealServer,
  room: Room,
  now: number,
) {
  const { due, takes, fits } = server;
  const state = stateOf(stored);
  if (state.status !== "PUBLISHING") return;
  comparePlaces(stored, server, room, now);
  const doc = asDoc(stored);
  const listed = upcoming(doc, room);
  const known = listed.filter((place) => place.at !== null);
  expect(known.map(({ channelId }) => channelId).sort()).toEqual(
    due(state, NEVER).sort(),
  );
  for (const { channelId, at } of known) {
    expect(due(state, at!)).toContain(channelId);
    if (at! > now) expect(due(state, at! - 1)).not.toContain(channelId);
  }
  const sheet = runSheet([doc], room);
  for (const { channels, isSure } of sheet) {
    expect(isSure).toBe(channels.every((id) => takes(state, id)));
    if (!channels.every((id) => fits(state, id))) seen.unfitOnItsWay++;
  }
  const live = liveNow(sheet, [doc], now);
  expect(live !== null).toBe(due(state, now).length > 0);
  if (live) {
    const { channels } = live.item!;
    const isHeld = !channels.every((id) => takes(state, id));
    expect(live.state === "held").toBe(isHeld);
    const last = Math.max(
      ...state.deliveries
        .filter(({ channelId }) => channels.includes(channelId))
        .map((delivery) => Date.parse(delivery.at)),
    );
    // Nothing is late that was queued only just now.
    if (now - last < MINUTE) expect(live.state).not.toBe("late");
  }
}

/** When a place gets it that has a time already. */
const listedAt = (doc: ReturnType<typeof asDoc>, id: string, room: Room) =>
  upcoming(doc, room).find(({ channelId }) => channelId === id)!.at!;

/** What is said of each place that is still to come, one by one. */
function comparePlaces(
  stored: StoredPost,
  server: RealServer,
  room: Room,
  now: number,
) {
  const state = stateOf(stored);
  const { due, takes, against, hopeless, isMended } = server;
  const doc = asDoc(stored);
  const lost = hopeless(state, now);
  for (const place of state.destinations) {
    const { channelId } = place;
    if (!isPending(state, channelId)) continue;
    const isOff = state.offBlogAt !== null && lost.includes(channelId);
    const isNow = due(state, now).includes(channelId);
    const real = !takes(state, channelId)
      ? "held up"
      : isOff
        ? "nothing to point to"
        : isNow
          ? "next"
          : due(state, NEVER).includes(channelId)
            ? "at "
            : "waits for the link";
    const name = room.channelName(channelId);
    const says = progressOf(place, state, room, now);
    if (real === "at ") {
      const zone = room.publication.timezone ?? "UTC";
      const next = listedAt(doc, channelId, room);
      const when = momentIn(zone, next);
      const isToday = when.day === momentIn(zone, now).day;
      const day = isToday ? "" : `on ${when.day} `;
      expect(says).toBe(`${name}: ${day}at ${when.clock}`);
    } else expect(says).toContain(`${name}: ${real}`);
    const again = sentAgainSays(doc, channelId, room, now);
    expect(again.includes("on its way"), again).toBe(real === "next");
    expect(again.includes("There is no link"), again).toBe(
      lost.includes(channelId),
    );
    const channel = room.channel(channelId);
    if (channel?.connectionState === "NEEDS_RECONNECT") seen.signInOnItsWay++;
    if (isOff) seen.offTheBlog++;

    const found = against(state, channelId);
    if (found.length === 0) continue;
    compareRest(stored, channelId, server, room, now);
    if (found[0].code === "alt-missing") seen.noDescription++;
    // With several, it names the first.
    if (found.length > 1) continue;
    const why = whyUnfit(state, channelId, room)!;
    expect(why.includes("can be changed once"), why).toBe(
      isMended(stored, channelId, now),
    );
  }
}

/** What is said of the others, beside a place that can't get it. */
function compareRest(
  stored: StoredPost,
  channelId: string,
  { sending }: RealServer,
  room: Room,
  now: number,
) {
  const state = stateOf(stored);
  const later = sending(stored, now);
  const main = state.destinations.find(({ role }) => role === "MAIN");
  const mainGoes = typeof later.get(main?.channelId ?? "") === "number";
  const others = state.deliveries.filter(
    (one) => one.channelId !== channelId && one.status !== "SKIPPED",
  );
  const isGoing = ({ channelId: id, status }: (typeof others)[number]) => {
    if (status === "SENT") return id !== "blog" || state.offBlogAt === null;
    if (!isPending(state, id)) return false;
    const when = later.get(id);
    return when === "once there is a link"
      ? mainGoes
      : typeof when === "number";
  };
  const failed = others.filter(({ status }) => status === "FAILED");
  const going = others.filter(isGoing);
  const rest = restWords(state, channelId, room) ?? "";
  expect(rest.includes("on its way"), rest).toBe(going.length > 0);
  expect(rest.includes("The rest"), rest).toBe(
    going.length > 0 && going.length + failed.length === others.length,
  );
  expect(rest.includes("It failed on"), rest).toBe(failed.length > 0);
}

/** Black words, and whether what has changed is there to see. */
export function compareWords(
  stored: StoredPost,
  newsroom: RandomNewsroom,
  room: Room,
) {
  const state = stateOf(stored);
  const doc = asDoc(stored);
  const coverage = coverageOf(doc, room);
  const { version, title, body, places } = coverage;
  const { rules } = newsroom.server();
  const { requiredApprovals, allowSelfApproval, reviewers } = rules;
  const shown = [title, ...(body ? [body] : []), ...places];
  const black = shown.flatMap((part) =>
    ink(part.text, part.approved)
      .filter(({ fresh }) => !fresh)
      .flatMap(({ text }) => wordsIn(text)),
  );
  if (state.publishingStartedAt != null) {
    // The rules of that moment have decided, and those since for each change.
    for (const word of black) {
      expect(newsroom.words.get(word)!.isOut, word).toBe(true);
    }
    const isChanged = state.deliveries.some((one) => !one.approved);
    if (!isChanged) expect(hasNews(coverage)).toBe(false);
  } else {
    for (const word of black) {
      const { by, approvedBy } = newsroom.words.get(word)!;
      if ([...approvedBy].some((id) => !reviewers.includes(id))) {
        seen.withoutApprover++;
      }
      const counts = [...approvedBy].filter(
        (id) => reviewers.includes(id) && (allowSelfApproval || id !== by),
      );
      expect(counts.length, word).toBeGreaterThanOrEqual(requiredApprovals);
    }
    // The same text as the one that was approved.
    if (stored.approved?.contentRevision === state.contentRevision) {
      const { missing } = approvalState(state, rules);
      expect(version !== null).toBe(missing === 0);
    }
    if (isApproved(state, room.rules)) expect(hasNews(coverage)).toBe(false);
  }
  compareNews(stored, newsroom, room);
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
    expect(whatIsNew(doc, room).onlySpace).toBe(false);
  }
}

/**
 * Whoever approves a post in the Composer sees one tab of it. So every word that
 * nobody has approved is in a part that the review names, with its tab.
 */
function compareNews(stored: StoredPost, newsroom: RandomNewsroom, room: Room) {
  const state = stateOf(stored);
  if (state.publishingStartedAt != null) return;
  const news = whatIsNew(asDoc(stored), room);
  const { rules } = newsroom.server();
  const isApproved = (word: string) => {
    const { by, approvedBy } = newsroom.words.get(word)!;
    const counts = [...approvedBy].filter(
      (id) =>
        rules.reviewers.includes(id) && (rules.allowSelfApproval || id !== by),
    );
    return counts.length >= rules.requiredApprovals;
  };
  const parts = new Map(news.parts.map((part) => [String(part.key), part]));
  const compared = (key: string, text: string, channelIds: string[]) => {
    const missing = wordsIn(text).filter((word) => !isApproved(word));
    if (missing.length === 0) return;
    seen.newInTabs++;
    const part = parts.get(key);
    expect(part?.newWords ?? 0, `${key}: ${text}`).toBeGreaterThanOrEqual(
      missing.length,
    );
    if (part && !part.isHidden && part.channelId !== null) {
      expect(channelIds).toContain(part.channelId);
    }
    for (const id of channelIds) expect(news.places).toContain(id);
  };
  compared("title", state.title, []);
  const { destinations } = state;
  const usesBody = destinations.filter(
    ({ role, text }) => role !== "TEASER" && text == null,
  );
  const shows = usesBody.map(({ channelId }) => channelId);
  compared("body", state.body, shows);
  if (parts.has("body")) {
    expect(parts.get("body")!.isHidden).toBe(shows.length === 0);
  }
  for (const { channelId, text } of destinations) {
    if (text != null) compared(`text:${channelId}`, text, [channelId]);
  }
}
