/**
 * Newsrooms in which anything may have happened, for comparing what the app
 * says with what the real rules do. The same seed always gives the same one.
 */
import { Post } from "../../../document-models/post/index.js";
import { can } from "../../../lib/roles.js";
import {
  emptyPost,
  played,
  Refused,
  verdict,
  type PostStep,
  type StoredPost,
} from "../lib/memory-posts.js";
import type { DestinationChoice, PublicationState } from "../lib/newsroom.js";
import { roomOf, type Room } from "../lib/room.js";
import { rulesOf } from "../lib/standing.js";
import { isPending, realServer, type RealServer } from "./real-server.js";
import { sampleNewsroom } from "./sample.js";

const { actions } = Post;
const MINUTE = 60_000;

/** Its channels and modules. Building the sample takes a while. */
const base = sampleNewsroom().snapshot();
const { channels: SAMPLE } = base.publication.state;
/** Its copies name the main post as their original, so they need its link. */
const DEV = { ...SAMPLE[0], id: "dev", moduleId: "dev", name: "DEV" };

/** Numbers from 0 to 1 that look random (mulberry32). */
export function dice(seed: number) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
  const upTo = (count: number) => Math.floor(next() * count);
  return {
    upTo,
    chance: (part: number) => next() < part,
    pick: <T>(from: readonly T[]): T => from[upTo(from.length)],
    some: <T>(from: readonly T[], part = 0.5) =>
      from.filter(() => next() < part),
  };
}
export type Dice = ReturnType<typeof dice>;

/** Who wrote a word, and whose approvals it has at this moment. */
export interface Word {
  by: string;
  approvedBy: Set<string>;
  /** Approved when publishing started, or for a changed place since then. */
  isOut: boolean;
}

export interface RandomNewsroom {
  /** Does something at random. False if the documents refused it. */
  step(): boolean;
  post(): StoredPost;
  now(): number;
  publication(): PublicationState;
  /** The app's own reading of the publication. */
  roomOf(memberId: string): Room;
  /** The server at this moment, to compare it with. */
  server: () => RealServer;
  /** Every word that anybody has written. Each is there only once. */
  words: ReadonlyMap<string, Word>;
  dice: Dice;
}

/** Those that can be a main place come first. */
const CHANNELS = [
  "blog",
  "substack",
  "x",
  "bluesky",
  "discord",
  "mastodon",
  "dev",
];
/** Descriptions of an image: a good one, none, and one that is too long. */
const ALTS = ["An old press", "A press", "", "And so on. ".repeat(180)];
const NAMES = ["Ada", "Ben", "Cleo", "Dov", "Eda", "Finn"];
/** All words of a text that stand for somebody's writing. */
export const wordsIn = (text: string) => text.match(/\bw\d+\b/g) ?? [];

export function randomNewsroom(seed: number): RandomNewsroom {
  const random = dice(seed);
  const { pick, chance, upTo, some } = random;
  let now = Date.parse("2027-01-12T08:00:00.000Z");
  let publication: PublicationState = {
    ...base.publication.state,
    requiredApprovals: 1 + upTo(chance(0.2) ? 4 : 2),
    allowSelfApproval: chance(0.15),
    members: NAMES.slice(0, 2 + upTo(NAMES.length - 1)).map((name, index) => ({
      id: name.toLowerCase(),
      name,
      role:
        index === 0 ? "ADMIN" : pick(["ADMIN", "EDITOR", "EDITOR", "AUTHOR"]),
      addedAt: "2027-01-01T08:00:00.000Z",
    })),
    channels: [...SAMPLE, DEV].filter(({ id }) => CHANNELS.includes(id)),
  };
  const words = new Map<string, Word>();
  const iso = (time = now) => new Date(time).toISOString();
  const server = () => realServer(publication, base.modules);

  // ── people ──────────────────────────────────────────────────────────────

  const state = () => stored.document.state.global;
  const member = (doing: Parameters<typeof can>[1]) => {
    const able = publication.members.filter(({ id, role }) =>
      can(role, doing, state().author?.id === id),
    );
    return { id: pick(able.length > 0 ? able : publication.members).id };
  };
  function written(by: string) {
    const word = `w${words.size}`;
    words.set(word, { by, approvedBy: new Set(), isOut: false });
    return word;
  }
  /** Adds a word, takes some out, or only moves them apart. */
  function reworded(text: string, by: string): string {
    const kept = text
      .split(" ")
      .filter((word) => word === "{link}" || !chance(0.15));
    if (chance(0.1)) return text.replace(" ", "  ");
    if (chance(0.8)) kept.splice(upTo(kept.length + 1), 0, written(by));
    return kept.join(" ");
  }
  function places(by: string): DestinationChoice[] {
    // Mostly on the blog, since the rest often points to it.
    const ids = [...some(["blog"], 0.6), ...some(CHANNELS.slice(1), 0.4)];
    const main = chance(0.9)
      ? ids.slice(0, 1).find((id) => chance(0.05) || CHANNELS.indexOf(id) < 2)
      : undefined;
    const takesPart = (id: string) => id !== "dev" || main !== undefined;
    const files = state().media;
    return ids.filter(takesPart).map((channelId) => {
      const role =
        channelId === main
          ? "MAIN"
          : main === undefined
            ? "POST"
            : channelId === "dev"
              ? "COPY"
              : pick(["TEASER", "TEASER", "COPY", "POST"] as const);
      const link = role === "TEASER" && chance(0.95) ? " {link}" : "";
      return {
        channelId,
        role,
        delayMinutes: channelId === main ? 0 : pick([0, 0, 5, 30, 1440, 4320]),
        ...(chance(0.5) ? { text: `${written(by)}${link}` } : {}),
        ...(files.length > 0 && chance(0.2) ? { mediaId: pick(files).id } : {}),
      };
    });
  }
  let images = 0;
  /** An image, mostly with a description that fits everywhere. */
  const image = (by: { id: string }) => {
    const id = `image${images++}`;
    return actions.addMedia({
      id,
      ref: `attachment://v1:${id}`,
      kind: "IMAGE",
      alt: chance(0.8) ? ALTS[0] : pick(ALTS),
      mimeType: "image/png",
      bytes: 180_000,
      width: 1200,
      height: 900,
      aiGenerated: false,
      by,
      at: iso(),
    });
  };

  const author = { id: pick(publication.members).id };
  let stored = emptyPost(`post${seed}`);
  stored = played(
    stored,
    actions.setUp({
      publicationId: "publication",
      driveId: "drive",
      title: written(author.id),
      status: "DRAFT",
      by: author,
      at: iso(),
    }),
    actions.setDestinations({
      destinations: places(author.id),
      by: author,
      at: iso(),
    }),
    actions.editContent({
      slug: "the-post",
      body: `${written(author.id)} ${written(author.id)}`,
      by: author,
      at: iso(),
    }),
    ...(chance(0.4) ? [image(author)] : []),
    ...(images > 0 && chance(0.7)
      ? [actions.setCover({ mediaId: "image0", by: author, at: iso() })]
      : []),
  );

  // ── what can happen ─────────────────────────────────────────────────────

  const play = (step: PostStep) => {
    stored = played(stored, step);
  };
  /** What the server does when it looks. */
  function look() {
    const { schedule, status } = state();
    const planned = !["PUBLISHING", "PUBLISHED", "ARCHIVED"].includes(status);
    if (planned && schedule && Date.parse(schedule.slotAt) <= now) {
      const begun = server().started(stored, now);
      if (begun) {
        wordsOf(state()).forEach((word) => (word.isOut = true));
        stored = begun;
      } else {
        const isStricter = status === "APPROVED" && chance(0.3);
        play(
          isStricter
            ? actions.returnToReview({ reason: "Stricter rules.", at: iso() })
            : actions.markMissed({ reason: "NOT_APPROVED", at: iso() }),
        );
      }
    }
    for (const id of server().due(state(), now)) {
      record(id, server().takes(state(), id) ? sendTo(id) : "FAILED");
    }
  }
  const sendTo = (id: string) =>
    server().moduleOf(id)?.delivery.kind === "handoff"
      ? "NEEDS_ACTION"
      : pick(["SENT", "SENT", "SENT", "FAILED", "UNCLEAR"] as const);
  const record = (
    channelId: string,
    status:
      | "SENT"
      | "FAILED"
      | "UNCLEAR"
      | "NEEDS_ACTION"
      | "QUEUED"
      | "SKIPPED",
  ) =>
    play(
      actions.recordDelivery({
        channelId,
        status,
        attempts: 1,
        at: iso(),
        ...(status === "SENT" && chance(0.85)
          ? { url: `https://${channelId}.example/post` }
          : {}),
        ...(status === "FAILED" ? { error: "It said no." } : {}),
      }),
    );

  function judge() {
    const by = member("review");
    const waiting = state().deliveries.find(
      (one) => one.status === "NEEDS_APPROVAL",
    );
    const comment = chance(0.25) ? "Not like that." : undefined;
    const before = state();
    const { rules } = server();
    play(verdict({ by, at: iso(), rules, comment }, waiting?.channelId));
    if (waiting) return passed(waiting.channelId);
    if (comment) words.forEach((word) => word.approvedBy.delete(by.id));
    else wordsOf(before).forEach((word) => word.approvedBy.add(by.id));
  }
  /** The new words of a place are out as well, once it is approved. */
  function passed(channelId: string) {
    const isApproved = state().deliveries.some(
      (one) => one.channelId === channelId && one.approved,
    );
    if (!isApproved) return;
    const place = state().destinations.filter(
      (one) => one.channelId === channelId,
    );
    for (const word of wordsOf({ ...state(), destinations: place })) {
      word.isOut = true;
    }
  }
  const wordsOf = ({ title, body, destinations }: ReturnType<typeof state>) =>
    [title, body, ...destinations.map(({ text }) => text ?? "")]
      .flatMap(wordsIn)
      .flatMap((word) => words.get(word) ?? []);

  function edit() {
    const by = member("editPost");
    const at = iso();
    const { title, body, destinations } = state();
    const place = destinations.length > 0 ? pick(destinations) : null;
    const change = pick([
      "body",
      "body",
      "title",
      "place",
      "places",
      "fewer",
      "file",
    ]);
    if (change === "file") {
      changeFile(by);
    } else if (change === "title") {
      play(actions.editContent({ title: reworded(title, by.id), by, at }));
    } else if (change === "places") {
      play(actions.setDestinations({ destinations: places(by.id), by, at }));
    } else if (change === "place" && place) {
      const text = chance(0.2) ? null : reworded(place.text ?? "", by.id);
      const { channelId } = place;
      play(actions.editDestination({ channelId, text, by, at }));
    } else if (change === "fewer" && place) {
      const { channelId } = place;
      play(actions.removeDestination({ channelId, by, at }));
    } else {
      play(actions.editContent({ body: reworded(body, by.id), by, at }));
    }
  }

  function changeFile(by: { id: string }) {
    const { media, coverId } = state();
    const at = iso();
    if (media.length === 0) return play(image(by));
    const { id } = pick(media);
    const mediaId = coverId === null ? id : null;
    play(
      pick([
        actions.updateMedia({ id, alt: pick(ALTS), by, at }),
        actions.setCover({ mediaId, by, at }),
        actions.removeMedia({ id, by, at }),
      ]),
    );
  }

  /** What nobody checks once the post is submitted. */
  function spoil() {
    const { destinations, title, media, author: writer } = state();
    // Mostly the author, whose words the others are about to approve anyway.
    const by = {
      id: writer && chance(0.7) ? writer.id : pick(publication.members).id,
    };
    const at = iso();
    if (media.length > 0 && chance(0.3)) {
      const { id } = pick(media);
      const alt = pick(ALTS.slice(2));
      return play(actions.updateMedia({ id, alt, by, at }));
    }
    if (destinations.length === 0 || chance(0.25)) {
      return play(
        chance(0.3)
          ? actions.editContent({ slug: chance(0.7) ? null : "a-post", by, at })
          : actions.editContent({ title: chance(0.7) ? "" : title, by, at }),
      );
    }
    // Teasers most of all: they are still to come when the main post is out.
    const teasers = destinations.filter(({ role }) => role === "TEASER");
    const from = teasers.length > 0 && chance(0.7) ? teasers : destinations;
    const { channelId, role } = pick(from);
    const link = role === "TEASER" || chance(0.5) ? " {link}" : "";
    const long = chance(0.7) ? " and so on".repeat(120) : "";
    const text = `${written(by.id)}${long}${link}`;
    const delayMinutes =
      role === "TEASER" ? pick([0, 30, 120, 2880]) : undefined;
    const change = { channelId, text, delayMinutes };
    play(actions.editDestination({ ...change, by, at }));
  }

  function deliver() {
    const open = state().deliveries.filter(
      ({ status }) => status !== "SENT" && status !== "SKIPPED",
    );
    if (open.length === 0) return look();
    const { channelId, status } = pick(open);
    const by = member("handleDelivery");
    if (status === "FAILED" && chance(0.5)) {
      const link = chance(0.8) ? " {link}" : "";
      const text = `${written(by.id)}${link}`;
      const files = state().media;
      const mediaId =
        files.length > 0 && chance(0.3) ? pick(files).id : undefined;
      const change = { channelId, text, mediaId };
      play(actions.reopenDestination({ ...change, by, at: iso() }));
    } else record(channelId, pick(["SENT", "QUEUED", "QUEUED", "SKIPPED"]));
  }

  /**
   * The post goes off the blog again. Nobody knows of one of the places that
   * point to it whether it is there, and mostly it is sent again after that.
   */
  function takeOff() {
    const off = () =>
      play(actions.takeOffBlog({ by: member("takeOffBlog"), at: iso() }));
    // Until those are due that follow after a while.
    now += 30 * MINUTE;
    const pointing = pointingToBlog().filter((id) =>
      server().due(state(), now).includes(id),
    );
    if (pointing.length === 0) return off();
    const unclear = pick(pointing);
    record(unclear, "UNCLEAR");
    off();
    if (chance(0.9)) record(unclear, "QUEUED");
  }
  /** The places that still wait to point to a post that is on the blog. */
  function pointingToBlog(): string[] {
    const { destinations, deliveries, offBlogAt } = state();
    const main = destinations.find(({ role }) => role === "MAIN");
    const isThere = deliveries.some(
      ({ channelId, status }) => channelId === "blog" && status === "SENT",
    );
    if (main?.channelId !== "blog" || !isThere || offBlogAt) return [];
    return destinations
      .filter(({ role }) => role === "TEASER" || role === "COPY")
      .map(({ channelId }) => channelId)
      .filter((id) => isPending(state(), id));
  }

  /** Settings change under a post that is on its way through. */
  function settle() {
    const { members, channels } = publication;
    const change = <T extends { id: string }>(from: T[], to: Partial<T>) => {
      if (from.length === 0) return from;
      const { id } = pick(from);
      return from.map((one) => (one.id === id ? { ...one, ...to } : one));
    };
    const [admin, ...others] = members;
    publication = {
      ...publication,
      ...pick([
        { requiredApprovals: 1 + upTo(3) },
        { allowSelfApproval: chance(0.3) },
        {
          members: [
            admin,
            ...change(others, { role: pick(["EDITOR", "AUTHOR"]) }),
          ],
        },
        { members: chance(0.3) ? [admin, ...others.slice(1)] : members },
        { channels: change(channels, { enabled: chance(0.7) }) },
        {
          channels: chance(0.2)
            ? channels.filter(({ id }) => id === "blog" || chance(0.8))
            : channels,
        },
        {
          // The blog is built in. Others can lose their integration.
          channels: channels.map((channel) =>
            channel.id === "blog" || chance(0.8)
              ? channel
              : {
                  ...channel,
                  moduleId: chance(0.3) ? "uninstalled" : channel.id,
                },
          ),
        },
        {
          channels: channels.map((channel) =>
            channel.id !== "blog" && chance(0.3)
              ? {
                  ...channel,
                  connectionState: pick([
                    "CONNECTED",
                    "CONNECTED",
                    "NEEDS_RECONNECT",
                    "DISCONNECTED",
                  ]),
                }
              : channel,
          ),
        },
      ]),
    };
  }

  const plan = () => {
    const slotAt = iso(now + pick([1, 10, 60, 600]) * MINUTE);
    play(actions.schedule({ slotAt, by: member("schedule"), at: iso() }));
  };
  const send = () =>
    play(actions.submit({ by: member("submitPost"), at: iso() }));

  /** What happens next for sure, since few get that far by chance. */
  const next: (() => void)[] = [];
  function toItsSlot() {
    const { schedule } = state();
    if (schedule) now = Math.max(now, Date.parse(schedule.slotAt));
    look();
  }

  function act() {
    const sure = next.shift();
    if (sure) return sure();
    const { status, schedule } = state();
    const isOut = status === "PUBLISHING" || status === "PUBLISHED";
    if (chance(0.08)) return settle();
    if (isOut) {
      if (chance(pointingToBlog().length > 0 ? 0.4 : 0.03)) return takeOff();
      return chance(0.35) ? look() : chance(0.5) ? judge() : deliver();
    }
    if (status === "IN_REVIEW" && chance(0.08)) return spoil();
    if (status === "IN_REVIEW" && chance(0.05)) return leave();
    if (!schedule && chance(0.3)) return plan();
    if (chance(status === "APPROVED" ? 0.5 : 0.1)) return look();
    if (status === "IN_REVIEW" && chance(0.75)) return judge();
    if (status === "APPROVED" && chance(0.15)) {
      const by = member("submitPost");
      return play(actions.withdraw({ by, at: iso() }));
    }
    return status !== "IN_REVIEW" && status !== "APPROVED" && chance(0.5)
      ? send()
      : edit();
  }

  /** Straight to its slot, since few would get there by chance. */
  function hurry() {
    const by = member("submitPost");
    play(actions.submit({ by, at: iso() }));
    if (chance(0.4)) spoil();
    if (chance(0.8)) edit();
    for (const { id } of publication.members) {
      if (state().status !== "IN_REVIEW") break;
      const { rules } = server();
      const step = verdict({ by: { id }, at: iso(), rules });
      const before = state();
      try {
        play(step);
        wordsOf(before).forEach((word) => word.approvedBy.add(id));
      } catch (error) {
        if (!(error instanceof Refused)) throw error;
      }
    }
    plan();
    const main = state().destinations.find(({ role }) => role === "MAIN");
    if (main && chance(0.45)) {
      publication = {
        ...publication,
        channels: publication.channels.map((channel) =>
          channel.id === main.channelId
            ? { ...channel, enabled: false }
            : channel,
        ),
      };
    }
    if (chance(0.12) && state().destinations.length > 0) {
      const { channelId } = pick(state().destinations);
      uninstall(channelId);
    }
    if (chance(0.6)) leave(chance(0.6));
    const following = state().destinations.filter((place) => place !== main);
    if (following.length > 0 && chance(0.3)) {
      signOut(pick(following).channelId);
    }
    if (chance(0.4)) next.push(toItsSlot, takeOff);
  }
  /** Its service wants somebody to sign in again. */
  function signOut(channelId: string) {
    publication = {
      ...publication,
      channels: publication.channels.map((channel) =>
        channel.id === channelId && channelId !== "blog"
          ? { ...channel, connectionState: "NEEDS_RECONNECT" }
          : channel,
      ),
    };
  }
  /** The channel stays, and nothing here knows how to post to it. */
  function uninstall(channelId: string) {
    publication = {
      ...publication,
      channels: publication.channels.map((channel) =>
        channel.id === channelId && channelId !== "blog"
          ? { ...channel, moduleId: "uninstalled" }
          : channel,
      ),
    };
  }
  /**
   * Somebody who has approved it goes, or is an author from now on. Or somebody
   * who has changed it is only an author now, and the rules are stricter.
   */
  function leave(isWriter = false) {
    const { reviews, contributors, author: writer } = state();
    const helped = isWriter
      ? contributors.map(({ id }) => id).filter((id) => id !== writer?.id)
      : reviews.map(({ reviewer }) => reviewer.id);
    const [admin, ...others] = publication.members;
    const gone = others.find(({ id }) => helped.includes(id));
    if (!gone) return;
    const members =
      !isWriter && chance(0.5)
        ? others.filter((one) => one !== gone)
        : others.map((one) =>
            one === gone ? { ...one, role: "AUTHOR" as const } : one,
          );
    const { requiredApprovals } = publication;
    publication = {
      ...publication,
      members: [admin, ...members],
      requiredApprovals: requiredApprovals + (isWriter ? 1 : 0),
    };
  }
  if (chance(0.7)) {
    try {
      hurry();
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
    }
  }

  return {
    step() {
      now += pick([1, 1, 1, 5, 20, 90]) * MINUTE + upTo(1000);
      const [before, written] = [stored, words.size];
      try {
        act();
        return true;
      } catch (error) {
        if (!(error instanceof Refused)) throw error;
        stored = before;
        // What was refused, nobody has written.
        for (const word of [...words.keys()].slice(written)) words.delete(word);
        return false;
      }
    },
    post: () => stored,
    now: () => now,
    publication: () => publication,
    roomOf: (memberId) => {
      const me = publication.members.find(({ id }) => id === memberId)!;
      return roomOf({
        ...base,
        me,
        rules: rulesOf(publication),
        publication: { id: "publication", state: publication },
      });
    },
    server,
    words,
    dice: random,
  };
}
