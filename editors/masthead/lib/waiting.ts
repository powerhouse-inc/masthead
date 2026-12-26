/**
 * Whom a text in review waits for: a post, or one place of it whose text was
 * changed on its way. All of it asks `approvalState` what would happen if these
 * people approved it, so it can't say anything else than the approval itself.
 */
import {
  approvalState,
  currentReviews,
  reviewsOfDestination,
  standingApprovals,
  type ReviewRules,
} from "../../../document-models/post/approval.js";
import { reviewsOfText } from "./of-state.js";
import { fingerprint } from "../../../document-models/post/fingerprint.js";
import { can } from "../../../lib/roles.js";
import type { PostState } from "./newsroom.js";
import type { Room } from "./room.js";
import { joined } from "./time.js";

type Matter = Parameters<typeof approvalState>[0];

/** Any text will do, since who may approve it doesn't depend on it. */
const BLANK = {
  title: "",
  excerpt: "",
  body: "",
  tags: [],
  media: [],
  destinations: [],
  contentRevision: 0,
};
const HASH = fingerprint(BLANK);

/** Who wrote it, and what they said about it as it is now. */
function matterOf(state: PostState, channelId?: string): Matter {
  const place = state.deliveries.find((one) => one.channelId === channelId);
  const { contributors } = place ?? state;
  const reviews = place
    ? reviewsOfDestination(state, place)
    : reviewsOfText(state);
  return {
    ...BLANK,
    contributors,
    // A long text would be hashed again for each question.
    reviews: reviews.map((review) => ({
      ...review,
      contentHash: HASH,
      contentRevision: BLANK.contentRevision,
    })),
  };
}

const withApprovalOf = (matter: Matter, ids: readonly string[]): Matter => ({
  ...matter,
  reviews: [
    ...matter.reviews,
    ...ids.map((id) => ({
      reviewer: { id },
      verdict: "APPROVE" as const,
      contentHash: HASH,
      contentRevision: BLANK.contentRevision,
      at: "",
    })),
  ],
});

/** What each writer's words still need, since they need it one by one. */
const byWriter = (matter: Matter): Matter[] =>
  matter.contributors.map((writer) => ({ ...matter, contributors: [writer] }));

/** Whether an approval by this person changes anything. */
const helps = (matter: Matter, id: string, rules: ReviewRules): boolean =>
  approvalState(withApprovalOf(matter, [id]), rules).missing <
  approvalState(matter, rules).missing;

function awaits(matter: Matter, id: string, rules: ReviewRules): boolean {
  if (!rules.reviewers.includes(id)) return false;
  const now = approvalState(matter, rules);
  if (now.blocked.includes(id)) return false;
  // Once their request was answered, only they can take it back.
  if (now.changesRequestedBy.includes(id)) return true;
  // All words are covered, so either such a request is all that is missing, or
  // anybody who reviews can confirm it.
  if (now.missing === 0) return now.changesRequestedBy.length === 0;
  return byWriter(matter).some((words) => helps(words, id, rules));
}

/** Whether the post waits for this person's approval, or for theirs among others. */
export const awaitsReviewBy = (
  state: PostState,
  id: string,
  rules: ReviewRules,
): boolean =>
  state.status === "IN_REVIEW" && awaits(matterOf(state), id, rules);

/** The same for a place that was changed after publishing started. */
export const awaitsPlace = (
  state: PostState,
  channelId: string,
  id: string,
  rules: ReviewRules,
): boolean =>
  state.deliveries.some(
    (one) => one.channelId === channelId && one.status === "NEEDS_APPROVAL",
  ) && awaits(matterOf(state, channelId), id, rules);

/** So many of these, whichever they are. */
interface Way {
  count: number;
  from: string[];
}

export type Wait =
  | {
      /** Without any one of them it can't be approved. */
      needed: string[];
      /** Each of these is enough beside them. Empty if they are enough. */
      ways: Way[];
      /** Instead of the ways, if there are too many to tell. */
      roughly: { least: number; most: number; from: string[] } | null;
    }
  /** So many approvals are missing even if everybody gives theirs. */
  | { lacking: number };

/** More people than this are not combined with each other. */
const FEW = 12;

const bitsIn = (bits: number): number => {
  let count = 0;
  for (let left = bits; left > 0; left &= left - 1) count++;
  return count;
};

/** All groups of these people that are enough, and not without any of them. */
function smallestGroups(
  people: readonly string[],
  open: readonly { missing: number; helpers: ReadonlySet<string> }[],
): string[][] {
  const words = open.map(({ missing, helpers }) => ({
    missing,
    who: people.reduce(
      (bits, id, index) => (helpers.has(id) ? bits | (1 << index) : bits),
      0,
    ),
  }));
  const isEnough = (group: number) =>
    words.every(({ missing, who }) => bitsIn(group & who) >= missing);
  const found: string[][] = [];
  for (let group = 1; group < 1 << people.length; group++) {
    if (!isEnough(group)) continue;
    const members = people.filter((_, index) => group & (1 << index));
    const isSmallest = people.every(
      (_, index) => !(group & (1 << index)) || !isEnough(group ^ (1 << index)),
    );
    if (isSmallest) found.push(members);
  }
  return found;
}

const combinations = (from: number, count: number): number =>
  count === 0 ? 1 : (combinations(from - 1, count - 1) * from) / count;

/** Groups of one size as one way, if they are all that there are among these. */
function wayOf(groups: readonly string[][], people: readonly string[]) {
  const count = groups[0].length;
  const from = people.filter((id) => groups.some((one) => one.includes(id)));
  return combinations(from.length, count) === groups.length
    ? { count, from }
    : null;
}

function waitFor(matter: Matter, rules: ReviewRules): Wait {
  const all = rules.reviewers;
  const after = (ids: readonly string[]) =>
    approvalState(withApprovalOf(matter, ids), rules);
  if (!after(all).approved) return { lacking: after(all).missing };
  // Nothing is missing, and somebody has to confirm it: see `awaits`.
  if (after([]).approved) {
    return all.length === 1
      ? { needed: [...all], ways: [], roughly: null }
      : { needed: [], ways: [{ count: 1, from: [...all] }], roughly: null };
  }
  const needed = all.filter(
    (id) => !after(all.filter((other) => other !== id)).approved,
  );
  if (after(needed).approved) return { needed, ways: [], roughly: null };

  const rest = withApprovalOf(matter, needed);
  const open = byWriter(rest)
    .map((words) => ({
      missing: approvalState(words, rules).missing,
      helpers: new Set(all.filter((id) => helps(words, id, rules))),
    }))
    .filter(({ missing }) => missing > 0);
  const others = all.filter((id) => open.some((one) => one.helpers.has(id)));
  const least = Math.max(...open.map(({ missing }) => missing));
  if (others.length > FEW) {
    // Those who wrote none of it are enough by themselves.
    const from = others.filter((id) =>
      open.every((one) => one.helpers.has(id)),
    );
    return from.length > least
      ? { needed, ways: [{ count: least, from }], roughly: null }
      : {
          needed,
          ways: [],
          roughly: { least, most: others.length, from: others },
        };
  }
  const groups = smallestGroups(others, open);
  const sizes = [...new Set(groups.map((group) => group.length))].sort(
    (one, other) => one - other,
  );
  const ways = sizes.flatMap((size) => {
    const ofSize = groups.filter((group) => group.length === size);
    const way = wayOf(ofSize, others);
    return way ? [way] : ofSize.map((from) => ({ count: size, from }));
  });
  // In one sentence there is room for two, or for one beside those who are needed.
  if (ways.length <= (needed.length > 0 ? 1 : 2)) {
    return { needed, ways, roughly: null };
  }
  const most = sizes.at(-1) ?? least;
  return { needed, ways: [], roughly: { least: sizes[0], most, from: others } };
}

/** One writer's words, and who has said yes to them. */
export interface LedgerLine {
  writer: string;
  approvedBy: string[];
  /** How many approvals these words still need. */
  missing: number;
  /** Whose approval would count for them. */
  canApprove: string[];
}

/** Who has approved whose words, for the post or for one changed place of it. */
export function ledgerOf(
  state: PostState,
  rules: ReviewRules,
  channelId?: string,
): LedgerLine[] {
  const now = matterOf(state, channelId);
  // Once it is on its way, one place can get another text. That takes nothing
  // back of what was approved, so the reviews of the post count as they did.
  const matter =
    channelId === undefined && state.publishingStartedAt != null
      ? {
          ...now,
          reviews: currentReviews(state).map((review) => ({
            ...review,
            contentHash: HASH,
            contentRevision: BLANK.contentRevision,
          })),
        }
      : now;
  const standing = standingApprovals(matter.reviews).map(
    ({ reviewer }) => reviewer.id,
  );
  return byWriter(matter).map((words) => {
    const [{ id: writer, approvedBy }] = words.contributors;
    // With self-approval allowed, only the approvals of this text are counted.
    const all = rules.allowSelfApproval
      ? standing
      : [...approvedBy, ...standing].filter((id) => id !== writer);
    return {
      writer,
      approvedBy: [...new Set(all)].filter((id) =>
        rules.reviewers.includes(id),
      ),
      missing: approvalState(words, rules).missing,
      canApprove: rules.reviewers.filter((id) => helps(words, id, rules)),
    };
  });
}

export const waitOf = (
  state: PostState,
  rules: ReviewRules,
  channelId?: string,
): Wait => waitFor(matterOf(state, channelId), rules);

const OR = new Intl.ListFormat("en-GB", { type: "disjunction" });
const COUNTS = ["no", "one", "two", "three", "four", "five"];
const inWords = (count: number) => COUNTS[count] ?? String(count);

/** `Noor or Kim`, `two of Noor, Kim and Lou`, or `Noor and Kim`. */
function wayInWords({ count, from }: Way): string {
  if (count === from.length) return joined(from);
  return count === 1 ? OR.format(from) : `${inWords(count)} of ${joined(from)}`;
}

/** As in `Waits for Dario, and for Noor or Kim`. Null if nobody is enough. */
export function waitsFor(
  state: PostState,
  { rules, shortName }: Room,
  channelId?: string,
): string | null {
  const wait = waitOf(state, rules, channelId);
  if ("lacking" in wait) return null;
  const { needed, ways, roughly } = wait;
  const all = joined(needed.map(shortName));
  const beside = (some: string) =>
    needed.length > 0 ? `${all}, and for ${some}` : some;
  if (roughly) {
    const { least, most } = roughly;
    const names = joined(roughly.from.map(shortName));
    const number =
      least === most
        ? // Not any two: only some of them are enough.
          `at least ${inWords(least)}`
        : `${inWords(least)} ${most === least + 1 ? "or" : "to"} ${inWords(most)}`;
    return beside(`${number} of ${names}`);
  }
  const named = ways.map(({ count, from }) => ({
    count,
    from: from.map(shortName),
  }));
  if (named.length === 0) return all;
  const [first, second] = named;
  if (named.length === 1) return beside(wayInWords(first));
  // `Kim, Lou, or Noor and Dario`: one of them, or the others together.
  const start = first.count === 1 ? first.from.join(", ") : wayInWords(first);
  return `${start}, or ${wayInWords(second)}`;
}

/**
 * What an admin can do about a text that nobody can approve, each of them
 * enough by itself. Empty if it can be approved.
 */
export function wayOut(
  state: PostState,
  rules: ReviewRules,
  channelId?: string,
): string[] {
  const matter = matterOf(state, channelId);
  const wait = waitFor(matter, rules);
  if (!("lacking" in wait)) return [];
  const { lacking } = wait;
  const isEnough = (other: ReviewRules) =>
    !("lacking" in waitFor(matter, other));
  const editors =
    lacking === 1 ? "one more editor" : `${inWords(lacking)} more editors`;
  const fewer = rules.requiredApprovals - lacking;
  if (fewer > 0 && isEnough({ ...rules, requiredApprovals: fewer })) {
    const approvals =
      fewer === 1 ? "one approval" : `${inWords(fewer)} approvals`;
    return [`add ${editors}`, `ask for ${approvals} only`];
  }
  return isEnough({ ...rules, allowSelfApproval: true })
    ? [`add ${editors}`, "let people approve their own words"]
    : [`add ${editors}`];
}

/** The same as a sentence, with who can do it. Empty if there is nothing to do. */
export function wayOutSays(
  state: PostState,
  { rules, me }: Room,
  channelId?: string,
): string {
  const ways = wayOut(state, rules, channelId);
  if (ways.length === 0) return "";
  const who = can(me.role, "manageMembers", false) ? "You can" : "An admin can";
  return `${who} ${OR.format(ways)}.`;
}

/** Whether nothing is missing any more once this person approves the post. */
export const isEnoughFrom = (
  state: PostState,
  id: string,
  rules: ReviewRules,
): boolean =>
  approvalState(withApprovalOf(matterOf(state), [id]), rules).approved;

/** Why nobody can approve it, and what to do about that. Null if they can. */
export function noWay(
  state: PostState,
  room: Room,
  channelId?: string,
): string | null {
  const { rules } = room;
  const wait = waitOf(state, rules, channelId);
  if (!("lacking" in wait)) return null;
  const { lacking } = wait;
  const matter = matterOf(state, channelId);
  const isLeft = rules.reviewers.some((id) => awaits(matter, id, rules));
  const all = isLeft
    ? "Even if everybody who may approve it does,"
    : "There is nobody left who can approve it, and";
  const missing =
    lacking === 1
      ? "one approval is missing"
      : `${inWords(lacking)} approvals are missing`;
  return `${all} ${missing}. ${wayOutSays(state, room, channelId)}`;
}
