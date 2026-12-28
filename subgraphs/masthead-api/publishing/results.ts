/**
 * What a result means for a delivery: what people see of it, and whether it is
 * tried again. Pure, so that it means the same after a crash.
 */
import { cleanText } from "../../../lib/blog/escape.js";
import { GRACE } from "../../../lib/deliveries.js";
import { postLink } from "../../../lib/post-link.js";
import type { SendResult } from "../engine/results.js";
import type { Row } from "./ledger.js";
import { provedBy, type NeverOut } from "./proof.js";
import { afterDoubt } from "./words.js";

export type Known =
  | Exclude<SendResult, { kind: "running" }>
  /** Masthead stopped it before the hand-over. */
  | { kind: "stopped"; reason: string }
  /** What an earlier round has sent is out, and this one hasn't sent anything. */
  | { kind: "earlier"; reason: string; at?: string };

const MINUTE = 60_000;

/** So often something is tried again by itself after "not sent". */
const NOT_SENT_WAITS = [MINUTE / 2, 2 * MINUTE, 5 * MINUTE, 15 * MINUTE];
/** So often after a channel has said when to come back. */
const RATE_LIMITS = 5;

export type Meaning = (
  | { status: "SENT" | "UNCLEAR" | "NEEDS_ACTION"; again?: undefined }
  | { status: "FAILED"; proof: NeverOut; error: string; again?: undefined }
  | { status: "QUEUED"; proof: NeverOut; again: Again }
) & {
  url?: string;
  error?: string;
  /** When it went out, if the engine or the channel says so. */
  at?: string;
};

/** How the row goes on, if it is tried again by itself. */
export interface Again {
  isNewId: boolean;
  notBefore: string;
  /** The channel has said when to come back, so it is due then. */
  dueAt?: string;
}

/** What else there is to know of a delivery. */
export interface Situation {
  /** Teasers or copies wait for its link. */
  isAwaited: boolean;
  /** The channel's name, for people. */
  channel: string;
  /** Where to look, and for what. Said after an unclear result. */
  where: string;
  /** Whether it is the blog, whose link Masthead makes itself. */
  isBlog?: boolean;
}

/** Then no link to an article leads anywhere for readers. */
const NOT_PUBLIC_BLOG =
  "The article is out, but this Switchboard has no public https address, so no link to it works. Whoever runs it has to set PUBLIC_URL and restart it. Then say here that the article is there. Or leave out the places that wait for its link.";

/** What isn't fit to be put into a teaser is asked for, as if there was none. */
function linkOf(text: string | undefined): string | undefined {
  const read = postLink(text ?? "");
  return "url" in read ? read.url.href : undefined;
}

/** People read it in a list, and a platform can answer with a whole page. */
const LONGEST = 500;
const LONGEST_REASON = 300;

const segmenter = new Intl.Segmenter();

/**
 * A text that is short enough. The middle goes: what happened is at the
 * beginning, and what to do about it at the end.
 */
export function shortened(text: string, most = LONGEST): string {
  const signs = Array.from(
    segmenter.segment(cleanText(text)),
    (one) => one.segment,
  );
  if (signs.length <= most) return signs.join("");
  const last = Math.floor(most / 3);
  const beginning = signs.slice(0, most - last - 3).join("");
  return `${beginning.trimEnd()} … ${signs.slice(-last).join("").trimStart()}`;
}

/** Whether nobody can be sure from now on, under this delivery id. */
export const isUnsure = ({ unsure }: Pick<Row, "unsure">, result: Known) =>
  unsure || result.kind === "unclear";

export function meaningOf(
  row: Pick<Row, "unsure" | "failures" | "handed_at">,
  result: Known,
  /** When it became known. */
  knownAt: string,
  { isAwaited, channel, where, isBlog }: Situation,
): Meaning {
  if (result.kind === "sent") {
    const url = linkOf(result.url);
    const { at } = result;
    if (url !== undefined) return { status: "SENT", url, at };
    if (!isAwaited) return { status: "SENT", at };
    if (isBlog && result.url !== undefined) {
      return { status: "NEEDS_ACTION", error: NOT_PUBLIC_BLOG };
    }
    const error = `The post is out, and ${channel} gave no link back. Other places wait for it: copy the post's link there and paste it here.`;
    return { status: "NEEDS_ACTION", error };
  }
  const reason = shortened(result.reason, LONGEST_REASON);
  if (result.kind === "earlier") {
    return { status: "UNCLEAR", error: `${reason} ${where}` };
  }
  const proof = provedBy(row, result);
  if (!proof) {
    const why = result.kind === "unclear" ? reason : afterDoubt(reason);
    return { status: "UNCLEAR", error: `${why} ${where}` };
  }
  const after = (time: string, wait: number) =>
    new Date(Date.parse(time) + wait).toISOString();
  if (result.kind === "not-sent" && row.failures < NOT_SENT_WAITS.length) {
    const notBefore = after(knownAt, NOT_SENT_WAITS[row.failures]);
    return {
      ...{ status: "QUEUED", proof, error: reason },
      again: { isNewId: false, notBefore },
    };
  }
  if (
    result.kind === "refused" &&
    result.retryAfterMs !== undefined &&
    row.failures < RATE_LIMITS &&
    // Later than that, it would be late by surprise.
    result.retryAfterMs <= GRACE
  ) {
    // It has said so when it answered, which can be long before this was read.
    const { at = knownAt, retryAfterMs: wait } = result;
    const earliest = result.at ?? row.handed_at;
    return {
      ...{ status: "QUEUED", proof, error: reason },
      again: {
        ...{ isNewId: true, notBefore: after(at, wait) },
        ...(earliest !== null && { dueAt: after(earliest, wait) }),
      },
    };
  }
  return { status: "FAILED", proof, error: reason };
}
