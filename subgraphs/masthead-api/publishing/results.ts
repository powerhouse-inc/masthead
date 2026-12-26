/**
 * What a result means for a delivery: what people see of it, and whether it is
 * tried again. Pure, so that it means the same after a crash.
 */
import { cleanText } from "../../../lib/blog/escape.js";
import { GRACE } from "../../../lib/deliveries.js";
import { postLink } from "../../../lib/post-link.js";
import type { SendResult } from "../engine/results.js";
import type { Row } from "./ledger.js";

export type Known =
  | Exclude<SendResult, { kind: "running" }>
  /** Masthead stopped it before the hand-over. */
  | { kind: "stopped"; reason: string };

const MINUTE = 60_000;

/** So often something is tried again by itself after "not sent". */
const NOT_SENT_WAITS = [MINUTE / 2, 2 * MINUTE, 5 * MINUTE, 15 * MINUTE];
/** So often after a channel has said when to come back. */
const RATE_LIMITS = 5;

export interface Meaning {
  status: "SENT" | "QUEUED" | "FAILED" | "UNCLEAR" | "NEEDS_ACTION";
  url?: string;
  error?: string;
  /** How the row goes on, if it is tried again by itself. */
  again?: { isNewId: boolean; notBefore: string };
}

/** What else there is to know of a delivery. */
export interface Situation {
  /** Teasers or copies wait for its link. */
  isAwaited: boolean;
  /** The channel's name, for people. */
  channel: string;
  /** Where to look, and for what. Said after an unclear result. */
  where: string;
}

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
  row: Pick<Row, "unsure" | "failures">,
  result: Known,
  /** When it became known. */
  knownAt: string,
  { isAwaited, channel, where }: Situation,
): Meaning {
  if (result.kind === "sent") {
    const url = linkOf(result.url);
    if (url !== undefined) return { status: "SENT", url };
    if (!isAwaited) return { status: "SENT" };
    const error = `The post is out, and ${channel} gave no link back. Other places wait for it: copy the post's link there and paste it here.`;
    return { status: "NEEDS_ACTION", error };
  }
  const reason = shortened(result.reason, LONGEST_REASON);
  if (isUnsure(row, result)) {
    const isNew = result.kind === "unclear";
    const why = isNew
      ? reason
      : `An earlier try may have gone out, and nobody knows. The last one says: ${reason}`;
    return { status: "UNCLEAR", error: `${why} ${where}` };
  }
  const again = (isNewId: boolean, wait: number): Meaning => ({
    status: "QUEUED",
    error: reason,
    again: {
      isNewId,
      notBefore: new Date(Date.parse(knownAt) + wait).toISOString(),
    },
  });
  if (result.kind === "not-sent" && row.failures < NOT_SENT_WAITS.length) {
    return again(false, NOT_SENT_WAITS[row.failures]);
  }
  if (
    result.kind === "refused" &&
    result.retryAfterMs !== undefined &&
    row.failures < RATE_LIMITS &&
    // Later than that, it would be late by surprise.
    result.retryAfterMs <= GRACE
  ) {
    return again(true, result.retryAfterMs);
  }
  return { status: "FAILED", error: reason };
}
