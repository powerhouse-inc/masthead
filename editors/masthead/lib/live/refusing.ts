/**
 * Turns whatever an action broke on into words for the person: the table under
 * "Errors" in `docs/page-api.md`.
 */
import type { PageCopy } from "../../../../lib/page-copy.js";
import type { Problem } from "../../../../lib/compose.js";
import type { Refusal, RefusalCode } from "../newsroom.js";
import { refusalOf } from "../refusals.js";
import { conflictWith } from "../revision.js";
import { titleOf } from "../standing.js";
import {
  Cancelled,
  NeverSent,
  NoAnswer,
  NotLetIn,
  Refused,
  saidBy,
  SignedOut,
  Unseen,
} from "./errors.js";
import type { Named } from "./sending.js";

/** What the page calls the codes of the API, where that has no name for them. */
const KINDS: Partial<Record<string, RefusalCode>> = {
  NOT_A_FOUNDER: "FORBIDDEN",
  ...of("REFUSED", [
    ...["NOT_A_MEMBER", "POST_NOT_FOUND", "OUT_ALREADY", "IMAGE_NOT_FOUND"],
    ...["SENDING", "NOT_CONNECTED", "WORKFLOWS_OFF", "NO_CONNECTION_NEEDED"],
    ...["NO_SIGN_IN_PAGE", "NO_PUBLIC_ADDRESS"],
  ]),
  // Nothing was done, and nobody is there for a moment.
  NOT_READY: "OFFLINE",
  ...of("INVALID", [
    ...["INVALID_ADDRESS", "INVALID_FIELD", "ADDRESS_NOT_USED", "BLANK_NAME"],
    ...["FIELD_MISSING", "UNKNOWN_FIELD", "UNKNOWN_LANGUAGE", "UNKNOWN_MODULE"],
    ...["UNKNOWN_TIMEZONE", "SLUG_TAKEN", "TOO_MUCH"],
    ...["AI_BAD_INPUT", "AI_TOO_LONG", "AI_NOT_TAKEN", "AI_BAD_ADDRESS"],
  ]),
  // Those that can pass, and those that nobody at the page can do much about.
  ...of("FAILED", [
    ...["BUSY", "CLOCK", "RULES", "INCOMPLETE", "INTERNAL_SERVER_ERROR"],
    ...["DRIVE_OPEN", "DRIVE_LINKED", "OTHER_MODE", "NOT_SET_UP"],
    ...["NOT_PROTECTED", "CONFLICT", "FAILED"],
  ]),
};
function of(kind: RefusalCode, codes: readonly string[]) {
  return Object.fromEntries(codes.map((code) => [code, kind]));
}

/** The page has sent something that it never should. */
const MISTAKES = new Set([
  ...["BAD_ACTION", "NOT_ALLOWED", "SIGNATURE", "INVALID_ORIGIN"],
  ...["BLANK_SETTING", "DUPLICATE_SETTING"],
]);

const NOT_YET =
  "Masthead can’t do that here yet. Ask whoever looks after your workspace to update it.";

/** What the action was about. */
export interface About {
  postId?: string;
  named?: Named;
  /** It was a decision about one place of the post. */
  isPlace?: boolean;
  /** It costs money, and the same call again ends in the first answer. */
  isPaid?: boolean;
}

export interface Refusing {
  /** The copy with all that the server has said until now, if it can be had. */
  latest: () => Promise<PageCopy | null>;
  isOnline: () => boolean;
}

/** With the title of the post that the API only has the id of. */
function naming(message: string, other: unknown, copy: PageCopy | null) {
  const post = copy?.posts.get(String(other));
  if (!post) return message;
  return message.replace(
    /^(?:Another post|One of the posts)/,
    `“${titleOf(post)}”`,
  );
}

async function conflict(
  { more, message }: Refused,
  { postId, named, isPlace = false }: About,
  { latest }: Refusing,
): Promise<Refusal> {
  const newer = postId && (await latest())?.posts.get(postId);
  if (!newer) return refusalOf({ code: "FAILED", message });
  const isText =
    more.brief === true ||
    (named?.expectedRevision !== undefined &&
      named.expectedRevision !== newer.state.contentRevision);
  if (isPlace || more.channelId !== undefined) {
    return conflictWith(newer, "place");
  }
  return conflictWith(newer, isText ? "text" : "review");
}

export async function refusalFrom(
  error: unknown,
  about: About,
  page: Refusing,
): Promise<Refusal> {
  if (error instanceof SignedOut) return refusalOf({ code: "SIGNED_OUT" });
  if (error instanceof Cancelled) return refusalOf({ code: "CANCELLED" });
  if (error instanceof NeverSent) return refusalOf({ code: "OFFLINE" });
  if (error instanceof NotLetIn) {
    const message =
      "Your sign-in can’t be checked right now, so nothing was changed. Masthead tries again by itself.";
    return refusalOf({ code: "OFFLINE", message });
  }
  if (error instanceof NoAnswer) {
    if (about.isPaid) return refusalOf({ code: "UNHEARD" });
    const next = page.isOnline()
      ? "Wait a moment, then look at it."
      : "Look at it once you are online again.";
    const message = `No answer came, so nobody knows whether it worked. ${next}`;
    return refusalOf({ code: "FAILED", message });
  }
  if (error instanceof Unseen) {
    const message =
      "It worked, but this page can’t show it yet. Wait a moment, or reload the page.";
    return refusalOf({ code: "FAILED", message });
  }
  if (!(error instanceof Refused)) {
    console.error(error);
    return refusalOf({ code: "FAILED" });
  }

  const { code, message, more } = error;
  if (code === "SLUG_USED_BEFORE") {
    return refusalOf({ code: "USED_BEFORE", message });
  }
  if (code === "CONFLICT") return conflict(error, about, page);
  if (code === "PROBLEMS" && Array.isArray(more.problems)) {
    const problems = more.problems as Problem[];
    return { code, message, problems };
  }
  if (code === "GRAPHQL_VALIDATION_FAILED") {
    return refusalOf({ code: "REFUSED", message: NOT_YET });
  }
  // The words are those of GraphQL, and for nobody.
  if (code === "BAD_USER_INPUT") return refusalOf({ code: "INVALID" });
  if (MISTAKES.has(code)) {
    console.error(`[masthead] The page sent something wrong: ${code}`);
    return refusalOf({ code: "FAILED", message });
  }
  if (code === "AI_VIDEO_RUNNING") {
    return { ...refusalOf({ code, message }), postId: String(more.postId) };
  }
  if (typeof more.postId === "string") {
    const says = naming(message, more.postId, await page.latest());
    return refusalOf({ code: KINDS[code] ?? code, message: says });
  }
  const kind = KINDS[code] ?? (code.startsWith("AI_") ? "REFUSED" : code);
  if (typeof more.errorName === "string" && kind === code) {
    // A rule of the document. The app has a sentence for each.
    if (code !== "FORBIDDEN") return refusalOf({ name: more.errorName });
  }
  return refusalOf({ code: kind, message: saidBy(error) });
}
