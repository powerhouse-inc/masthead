/**
 * What the door looks at in the actions themselves: their form, who signed
 * them, what they are, when they say they were made, and the rules they name.
 *
 * The reactor checks signatures, too, and roles where it enforces policies. But it judges an action by the
 * date its sender wrote on it, and signs what comes unsigned with the
 * Switchboard's own key. So neither may get past here.
 */
import {
  canonicalJson,
  hashActionV2,
  type Action,
  type ActionSigner,
} from "document-model";
import { z } from "zod";
import type { ReviewRules } from "../../document-models/post/approval.js";
import { LIMITS, tooLongIn, WHAT_TO_DO, type Limit } from "../../lib/limits.js";
import { problem } from "./errors.js";
import {
  DISCUSS,
  EDIT_POSTS,
  mayDo,
  WRITE_POST,
} from "./permissions/policy.js";
import { switchboard } from "./permissions/switchboard.js";
import type { Role } from "../../lib/roles.js";
import { hasOnlyItsFields } from "./inputs.js";

// ── how much ──────────────────────────────────────────────────────────────

export const tooMuch = (what: Limit) =>
  problem("TOO_MUCH", WHAT_TO_DO[what], { what, most: LIMITS[what] });

/** Whether it takes at most so many bytes. Stops as soon as it takes more. */
function takesAtMost(value: unknown, bytes: number): boolean {
  let left = bytes;
  // Not by recursion: somebody could nest it a million times.
  const open: unknown[] = [value];
  while (left >= 0 && open.length > 0) {
    const next = open.pop();
    left -= typeof next === "string" ? Buffer.byteLength(next) : 1;
    if (typeof next !== "object" || next === null) continue;
    if (Array.isArray(next) && next.length > left) return false;
    for (const key in next) {
      left -= Array.isArray(next) ? 0 : Buffer.byteLength(key);
      if (left < 0) return false;
      open.push((next as Record<string, unknown>)[key]);
    }
  }
  return left >= 0;
}

/** Refuses what is too much to even look at. */
export function requireFew(sent: readonly unknown[]): void {
  if (sent.length > LIMITS.actions) throw tooMuch("actions");
  if (!takesAtMost(sent, LIMITS.bytes)) throw tooMuch("bytes");
}

/**
 * Refuses texts and lists that a document has no room for. In an action that
 * goes for its id and its signer, too: the reactor stores them with it.
 */
export function requireRoom(actions: readonly Pick<Action, "type">[]): void {
  for (const action of actions) {
    const what = tooLongIn(action.type, action);
    if (what) throw tooMuch(what);
  }
}

// ── form ──────────────────────────────────────────────────────────────────

const text = z.string().min(1).max(200);
/** Strict: the signature covers nothing else, so it would go in unnoticed. */
const Actions = z
  .array(
    z.strictObject({
      id: text,
      type: text,
      scope: text,
      timestampUtcMs: z.string().max(200),
      input: z.record(z.string(), z.unknown()),
      context: z.unknown().optional(),
    }),
  )
  .min(1);

/** The database takes no zero character, and no half of a surrogate pair. */
function isStorable(value: unknown): boolean {
  if (typeof value === "string") {
    return !value.includes("\0") && value.isWellFormed();
  }
  return (
    typeof value !== "object" ||
    value === null ||
    Object.entries(value).every((entry) => entry.every(isStorable))
  );
}

export const badAction = () =>
  problem(
    "BAD_ACTION",
    "The app sent something that isn't a change to a post. Reload the page and try again.",
  );

/** The actions, exactly as they came. */
export function requireActions(sent: readonly unknown[]): Action[] {
  if (!Actions.safeParse(sent).success) throw badAction();
  return sent as Action[];
}

/**
 * Refuses a text that the database would refuse, again and again, and that the
 * reactor would then write into the log. In an action that goes for its id, its
 * signer and the names of its fields, too.
 */
export function requireStorable(texts: unknown): void {
  if (isStorable(texts)) return;
  throw problem(
    "INVALID",
    "The text has an invisible character that can't be stored. Paste it again as plain text.",
  );
}

// ── signature ─────────────────────────────────────────────────────────────

const Signer = z.strictObject({
  signer: z.strictObject({
    user: z.strictObject({
      address: z.string(),
      networkId: z.string(),
      chainId: z.number(),
    }),
    app: z.strictObject({ name: z.string(), key: z.string().min(1) }),
    // The reactor would look at the last one only.
    signatures: z.tuple([
      z.tuple([z.string(), z.string(), z.string(), z.string(), z.string()]),
    ]),
  }),
});

const signerOf = ({ context }: Action): ActionSigner | undefined =>
  Signer.safeParse(context).data?.signer;

export const signatureProblem = (more?: Record<string, unknown>) =>
  problem(
    "SIGNATURE",
    "This isn't signed by you, for this post. Sign out and in again, and try once more.",
    more,
  );

/**
 * Whether the caller has signed each action for this post and its main branch.
 * Ids are compared as they are, so only the one spelling of an address counts.
 * That the key belongs to the caller, the reactor finds out.
 */
async function isSignedBy(
  action: Action,
  caller: string,
  documentId: string,
): Promise<boolean> {
  const signer = signerOf(action);
  if (signer?.user.address !== caller) return false;
  const [[, key, hash]] = signer.signatures;
  if (key !== signer.app.key) return false;
  try {
    const target = { documentId, branch: "main" };
    return hash === (await hashActionV2(action, target, signer));
  } catch {
    return false;
  }
}

export async function requireSignatures(
  actions: readonly Action[],
  caller: string,
  documentId: string,
): Promise<void> {
  const checks = await Promise.all(
    actions.map((action) => isSignedBy(action, caller, documentId)),
  );
  if (!checks.every(Boolean)) throw signatureProblem();
}

// ── what people may send ──────────────────────────────────────────────────

const BY_PEOPLE = new Set([...WRITE_POST, ...DISCUSS, ...EDIT_POSTS]);

/** Refuses other operations, and fields that an operation doesn't have. */
export function requirePeoplesActions(actions: readonly Action[]): void {
  const isTheirs = ({ type, scope }: Action) =>
    scope === "global" && BY_PEOPLE.has(type);
  if (!actions.every(isTheirs)) {
    throw problem(
      "NOT_ALLOWED",
      "The app sent something that people can't do to a post. Reload the page and try again.",
    );
  }
  if (!actions.every(hasOnlyItsFields)) throw badAction();
}

export const notAllowed = (more?: Record<string, unknown>) =>
  problem(
    "FORBIDDEN",
    "You may not do this to this post. Authors change their own posts, and editors all of them. Ask an editor or admin.",
    more,
  );

/**
 * Refuses what the policy of a post forbids, since a reactor that doesn't
 * enforce it won't: what the caller's role doesn't allow, what they do in
 * somebody else's name, and what is signed with the Switchboard's own key.
 */
export function requireRights(
  actions: readonly Action[],
  { id, role }: { id: string; role: Role },
  author: string | undefined,
): void {
  const { key } = switchboard().host;
  const isAllowed = (action: Action) =>
    mayDo(role, action.type, author === id) &&
    (action.input as { by?: { id?: unknown } }).by?.id === id &&
    signerOf(action)?.app.key !== key;
  if (!actions.every(isAllowed)) throw notAllowed();
}

// ── date ──────────────────────────────────────────────────────────────────

const BEHIND_MS = 60_000;
/**
 * The app dates by the server's clock, and a little behind it. Whoever is ahead
 * makes all others wait until then, so with more than this, one person could
 * keep them out of a post.
 */
export const AHEAD_MS = 100;
/** Nothing but a clock that was put back gets a post this far ahead. */
const PUT_BACK_MS = 2000;

export interface Moment {
  /** The server's time. */
  now: number;
  /** The last thing that happened to the post, or to who may do what. */
  after: string;
  /** When the post goes out, if it has a time. */
  slotAt: string | null;
}

/** The time that a date tells, if it has the one form that all compare the same. */
export function timeOf(written: unknown): number | undefined {
  if (typeof written !== "string") return undefined;
  const time = Date.parse(written);
  if (Number.isNaN(time)) return undefined;
  return new Date(time).toISOString() === written ? time : undefined;
}

/**
 * Whether the actions were made just now, one after the other, and after
 * everything in the post and the last change of a role: see `accepted.ts`.
 *
 * An approval that comes after the post's time must not say that it came
 * before, not even by a second: nothing in the history would show it. And one
 * that is in time must not count as late because a clock is fast.
 */
export function isCurrent(
  actions: readonly Action[],
  { now, after, slotAt }: Moment,
): boolean {
  let last = Date.parse(after);
  const slot = slotAt === null ? Infinity : Date.parse(slotAt);
  return actions.every(({ timestampUtcMs, input }) => {
    const time = timeOf(timestampUtcMs);
    if (time === undefined || time <= last) return false;
    last = time;
    return (
      (input as { at?: unknown }).at === timestampUtcMs &&
      time >= now - BEHIND_MS &&
      time <= now + AHEAD_MS &&
      time > slot === now > slot
    );
  });
}

/**
 * With both times the app can date the actions so that they fit: by the
 * server's clock, and at least a millisecond after what is there. The revision
 * tells it whether that would still be about the text that the person has seen.
 */
export const clockProblem = ({ now, after }: Moment, contentRevision: number) =>
  problem(
    "CLOCK",
    Date.parse(after) > now + PUT_BACK_MS
      ? `The Switchboard's clock was put back, so nothing can change here before ${after}. Try again then.`
      : "Somebody was faster, or this device's clock is off. Try again. If that doesn't help, set the clock.",
    { time: new Date(now).toISOString(), after, contentRevision },
  );

// ── rules ─────────────────────────────────────────────────────────────────

const NAMES_RULES = new Set(["REVIEW", "REVIEW_DESTINATION"]);

/** Whether it is a review, of the post or of one place. */
export const namesRules = ({ type }: Pick<Action, "type">): boolean =>
  NAMES_RULES.has(type);

/** One form for the same rules, in whatever order the reviewers come. */
const inOneForm = ({ reviewers, ...rest }: ReviewRules) =>
  canonicalJson({ ...rest, reviewers: reviewers.toSorted() });

const Rules = z.object({
  rules: z.strictObject({
    requiredApprovals: z.number(),
    allowSelfApproval: z.boolean(),
    reviewers: z.array(z.string()),
  }),
});

/** The reducers believe the rules in a review, so they have to be true. */
export function requireRules(
  actions: readonly Action[],
  rules: ReviewRules,
): void {
  const real = inOneForm(rules);
  const isTrue = ({ input }: Action) => {
    const { data } = Rules.safeParse(input);
    return data !== undefined && inOneForm(data.rules) === real;
  };
  if (actions.filter(namesRules).every(isTrue)) return;
  throw problem(
    "RULES",
    "The publication's review rules, or who may review, have changed. Try again.",
    { rules },
  );
}
