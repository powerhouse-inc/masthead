/**
 * Whom a text in review waits for: a post, or one place of it whose text was
 * changed on its way. All of it asks `approvalState` what would happen if these
 * people approved it, so it can't say anything else than the approval itself.
 */
import {
  approvalState,
  reviewsOfDestination,
  reviewsOfText,
  type ReviewRules,
} from "../../../document-models/post/approval.js";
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

export type Wait =
  | {
      /** Without any one of them it can't be approved. */
      needed: string[];
      /** So many of these are needed as well, whichever they are. */
      choice: { count: number; from: string[] } | null;
    }
  /** So many approvals are missing even if everybody gives theirs. */
  | { lacking: number };

const anyOf = (ids: readonly string[]): Wait =>
  ids.length === 1
    ? { needed: [...ids], choice: null }
    : { needed: [], choice: { count: 1, from: [...ids] } };

function waitFor(matter: Matter, rules: ReviewRules): Wait {
  const all = rules.reviewers;
  const after = (ids: readonly string[]) =>
    approvalState(withApprovalOf(matter, ids), rules);
  if (!after(all).approved) return { lacking: after(all).missing };
  // Nothing is missing, and somebody has to confirm it: see `awaits`.
  if (after([]).approved) return anyOf(all);
  const needed = all.filter(
    (id) => !after(all.filter((other) => other !== id)).approved,
  );
  if (after(needed).approved) return { needed, choice: null };

  const rest = withApprovalOf(matter, needed);
  const open = byWriter(rest)
    .map((words) => ({
      missing: approvalState(words, rules).missing,
      helpers: new Set(all.filter((id) => helps(words, id, rules))),
    }))
    .filter(({ missing }) => missing > 0);
  const count = (id: string) =>
    open.filter(({ helpers }) => helpers.has(id)).length;
  const others = all.filter((id) => count(id) > 0);
  // The smallest number that is enough whoever they are. Nobody in `others` is
  // needed, so it is smaller than all of them.
  for (let size = 1; size < others.length; size++) {
    let from = others;
    while (from.length > size) {
      const useless = ({ helpers }: (typeof open)[number]) =>
        from.filter((id) => !helpers.has(id));
      const short = open.find((words) => {
        return size - useless(words).length < words.missing;
      });
      if (!short) return { needed, choice: { count: size, from } };
      const [worst] = useless(short).toSorted(
        (one, other) => count(one) - count(other),
      );
      // Even if all of them help, there are too few.
      if ((worst as string | undefined) === undefined) break;
      from = from.filter((id) => id !== worst);
    }
  }
  return { needed: [...needed, ...others], choice: null };
}

export const waitOf = (
  state: PostState,
  rules: ReviewRules,
  channelId?: string,
): Wait => waitFor(matterOf(state, channelId), rules);

const OR = new Intl.ListFormat("en-GB", { type: "disjunction" });
const COUNTS = ["no", "one", "two", "three", "four", "five"];
const inWords = (count: number) => COUNTS[count] ?? String(count);

/** As in `Waits for Dario, and for Noor or Kim`. Null if nobody is enough. */
export function waitsFor(
  state: PostState,
  { rules, shortName }: Room,
  channelId?: string,
): string | null {
  const wait = waitOf(state, rules, channelId);
  if ("lacking" in wait) return null;
  const { needed, choice } = wait;
  const all = joined(needed.map(shortName));
  if (!choice) return all;
  const names = choice.from.map(shortName);
  const some =
    choice.count === 1
      ? OR.format(names)
      : `${inWords(choice.count)} of ${joined(names)}`;
  return needed.length > 0 ? `${all}, and for ${some}` : some;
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

/** Why nobody can approve it, and what to do about that. Null if they can. */
export function noWay(
  state: PostState,
  { rules, me }: Room,
  channelId?: string,
): string | null {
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
  const who = can(me.role, "manageMembers", false) ? "You can" : "An admin can";
  const ways = OR.format(wayOut(state, rules, channelId));
  return `${all} ${missing}. ${who} ${ways}.`;
}
