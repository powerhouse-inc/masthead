/**
 * Newsrooms in which anything may have happened, for comparing what the app
 * says with what the real rules do. The same seed always gives the same one.
 */
import { Post } from "../../../document-models/post/index.js";
import { fingerprint } from "../../../document-models/post/fingerprint.js";
import {
  firstDeliveries,
  releasable,
  type ModuleOf,
} from "../../../lib/deliveries.js";
import { can } from "../../../lib/roles.js";
import {
  emptyPost,
  played,
  Refused,
  verdict,
  type PostStep,
  type StoredPost,
} from "../lib/memory-posts.js";
import type {
  Channel,
  DestinationChoice,
  PublicationState,
} from "../lib/newsroom.js";
import { roomOf, type Room } from "../lib/room.js";
import { rulesOf } from "../lib/standing.js";
import { sampleNewsroom } from "./sample.js";

const { actions } = Post;
const MINUTE = 60_000;

/** Its channels and modules. Building the sample takes a while. */
const base = sampleNewsroom().snapshot();

/** Numbers from 0 to 1 that look random (mulberry32). */
function dice(seed: number) {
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
}

export interface RandomNewsroom {
  /** Does something at random. False if the documents refused it. */
  step(): boolean;
  post(): StoredPost;
  now(): number;
  publication(): PublicationState;
  roomOf(memberId: string): Room;
  /** Every word that anybody has written. Each is there only once. */
  words: ReadonlyMap<string, Word>;
  dice: Dice;
}

/** Those that can be a main place come first. */
const CHANNELS = ["blog", "substack", "x", "bluesky", "discord", "mastodon"];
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
    channels: base.publication.state.channels.filter(({ id }) =>
      CHANNELS.includes(id),
    ),
  };
  const words = new Map<string, Word>();
  const iso = (time = now) => new Date(time).toISOString();
  const moduleOf: ModuleOf = (channelId) => {
    const channel = publication.channels.find(({ id }) => id === channelId);
    return base.modules.find(({ id }) => id === channel?.moduleId);
  };
  const rules = () => {
    const { reviewers, ...rest } = rulesOf(publication);
    return { ...rest, reviewers: [...reviewers] };
  };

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
    words.set(word, { by, approvedBy: new Set() });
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
    const ids = some(CHANNELS, 0.4);
    const main = chance(0.9)
      ? ids.slice(0, 1).find((id) => chance(0.05) || CHANNELS.indexOf(id) < 2)
      : undefined;
    return ids.map((channelId) => {
      const role =
        channelId === main
          ? "MAIN"
          : main === undefined
            ? "POST"
            : pick(["TEASER", "TEASER", "COPY", "POST"] as const);
      const link = role === "TEASER" && chance(0.95) ? " {link}" : "";
      return {
        channelId,
        role,
        delayMinutes: channelId === main ? 0 : pick([0, 0, 5, 30]),
        ...(chance(0.5) ? { text: `${written(by)}${link}` } : {}),
      };
    });
  }

  const author = { id: pick(publication.members).id };
  let stored = played(
    emptyPost(`post${seed}`),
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
      body: `${written(author.id)} ${written(author.id)}`,
      by: author,
      at: iso(),
    }),
  );

  // ── what can happen ─────────────────────────────────────────────────────

  const play = (step: PostStep) => {
    stored = played(stored, step);
  };
  const working = ({ enabled, connectionState }: Channel) =>
    enabled && connectionState === "CONNECTED";

  /** The server, which goes by the documents and `lib/deliveries.ts` alone. */
  function look() {
    const { schedule, status, destinations } = state();
    const planned = !["PUBLISHING", "PUBLISHED", "ARCHIVED"].includes(status);
    if (planned && schedule && Date.parse(schedule.slotAt) <= now) {
      try {
        play(
          actions.startPublishing({
            deliveries: firstDeliveries(destinations, moduleOf),
            contentHash: fingerprint(state()),
            rules: rules(),
            at: iso(),
          }),
        );
      } catch (error) {
        if (!(error instanceof Refused)) throw error;
        const isStricter = status === "APPROVED" && chance(0.5);
        play(
          isStricter
            ? actions.returnToReview({ reason: "Stricter rules.", at: iso() })
            : actions.markMissed({ reason: "NOT_APPROVED", at: iso() }),
        );
      }
    }
    for (const id of releasable(state(), moduleOf, new Date(now))) {
      const channel = publication.channels.find((one) => one.id === id);
      const outcome = !channel || !working(channel) ? "FAILED" : sendTo(id);
      record(id, outcome);
    }
  }
  const sendTo = (id: string) =>
    moduleOf(id)?.delivery.kind === "handoff"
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
    play(
      verdict({ by, at: iso(), rules: rules(), comment }, waiting?.channelId),
    );
    if (waiting) return;
    if (comment) words.forEach((word) => word.approvedBy.delete(by.id));
    else wordsOf(before).forEach((word) => word.approvedBy.add(by.id));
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
    const change = pick(["body", "body", "title", "place", "places", "fewer"]);
    if (change === "title") {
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

  function deliver() {
    const open = state().deliveries.filter(
      ({ status }) => status !== "SENT" && status !== "SKIPPED",
    );
    if (open.length === 0) return look();
    const { channelId, status } = pick(open);
    const by = member("handleDelivery");
    if (status === "FAILED" && chance(0.5)) {
      const text = written(by.id);
      play(actions.reopenDestination({ channelId, text, by, at: iso() }));
    } else record(channelId, pick(["SENT", "QUEUED", "QUEUED", "SKIPPED"]));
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
      ] as const),
    } as PublicationState;
  }

  const plan = () => {
    const slotAt = iso(now + pick([1, 10, 60, 600]) * MINUTE);
    play(actions.schedule({ slotAt, by: member("schedule"), at: iso() }));
  };
  const send = () =>
    play(actions.submit({ by: member("submitPost"), at: iso() }));

  function act() {
    const { status, schedule } = state();
    const isOut = status === "PUBLISHING" || status === "PUBLISHED";
    if (chance(0.08)) return settle();
    if (isOut) {
      if (chance(0.03)) {
        const by = member("takeOffBlog");
        return play(actions.takeOffBlog({ by, at: iso() }));
      }
      return chance(0.35) ? look() : chance(0.5) ? judge() : deliver();
    }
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
    for (const { id } of publication.members) {
      if (state().status !== "IN_REVIEW") break;
      const step = verdict({ by: { id }, at: iso(), rules: rules() });
      const before = state();
      try {
        play(step);
        wordsOf(before).forEach((word) => word.approvedBy.add(id));
      } catch (error) {
        if (!(error instanceof Refused)) throw error;
      }
    }
    plan();
  }
  if (chance(0.6)) {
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
        rules: rules(),
        publication: { id: "publication", state: publication },
      });
    },
    words,
    dice: random,
  };
}
