/** Verdicts, which count only for the text that the person has read. */
import { generateId } from "document-model";
import type { ReviewRules } from "../../../../document-models/post/approval.js";
import {
  destinationFingerprint,
  fingerprint,
} from "../../../../document-models/post/fingerprint.js";
import { Post } from "../../../../document-models/post/index.js";
import type { Problem } from "../../../../lib/compose.js";
import type { PostDoc, ReviewActions } from "../newsroom.js";
import { whyImagesWait } from "../outside.js";
import { areNoticesAsRead } from "../as-read.js";
import { OUT_MEANWHILE } from "../may-be-out.js";
import { Refused } from "./errors.js";
import type { Change, Step } from "./sending.js";
import type { Work } from "./work.js";
import { LATER, ruleBroken } from "./writing.js";

const { actions } = Post;
const TRIES = 5;

/**
 * Whether a verdict on `read` still says the same about the post as it is now:
 * it is the same text, and nobody has asked for changes meanwhile.
 */
function isStillMeant({ state: read }: PostDoc, { state: now }: PostDoc) {
  return (
    now.contentRevision === read.contentRevision &&
    now.reviews
      .slice(read.reviews.length)
      .every(({ verdict }) => verdict === "APPROVE")
  );
}

export function reviewActions(work: Work): ReviewActions {
  const { address, copy, watch, send, run } = work;
  const who = { by: { id: address }, at: LATER };

  /**
   * Signs the verdict, and signs it again if only what surrounds it has changed:
   * the rules, or another review at the same moment, which is normal. The hash
   * stays that of the text which was read.
   */
  async function judge(
    until: number,
    read: PostDoc,
    stepWith: (rules: ReviewRules) => Step,
    /** Before each try, since the page has learned more by then. */
    check: () => void,
  ): Promise<Change> {
    let seenReviews = read.state.reviews.length;
    for (let tries = 1; ; tries++) {
      check();
      const { rules } = copy().publication;
      const step = stepWith({ ...rules, reviewers: [...rules.reviewers] });
      try {
        return await send(until, read.id, [step], { seenReviews });
      } catch (error) {
        if (!(error instanceof Refused) || tries === TRIES) throw error;
        const { code, more } = error;
        if (code !== "RULES" && code !== "CONFLICT") throw error;
        await watch.fresh(until);
        if (code === "RULES") {
          const { reviewers } = copy().publication.rules;
          if (!reviewers.includes(address)) throw ruleBroken("NotAReviewer");
          continue;
        }
        const now = work.post(read.id);
        if (more.channelId !== undefined || !isStillMeant(read, now)) {
          throw error;
        }
        seenReviews = now.state.reviews.length;
      }
    }
  }

  const answered = <T>(
    read: PostDoc,
    isYes: boolean,
    stepWith: (rules: ReviewRules) => Step,
    ended: (change: Change) => T,
    channelId?: string,
  ) =>
    run(
      async (until) => {
        const waits = () => (isYes ? whyImagesWait(work.post(read.id)) : null);
        // Nothing that the person signs says where it may be out. So the page
        // looks once more, and they read what has come in since.
        const check = () => {
          if (!isYes) return;
          if (!areNoticesAsRead(read, work.post(read.id), channelId)) {
            throw new Refused(OUT_MEANWHILE, "REFUSED");
          }
          const why = waits();
          if (why !== null) throw new Refused(why, "REFUSED");
        };
        if (isYes) await watch.fresh(until);
        try {
          return ended(await judge(until, read, stepWith, check));
        } catch (error) {
          throw imagesWait(error, waits) ?? error;
        }
      },
      {
        postId: read.id,
        named: { expectedRevision: read.state.contentRevision },
      },
    );

  const ofPost = (read: PostDoc, comment?: string) => {
    const input = {
      ...{ id: generateId(), comment, contentHash: fingerprint(read.state) },
      verdict: comment === undefined ? "APPROVE" : "REQUEST_CHANGES",
    } as const;
    return (rules: ReviewRules) => actions.review({ ...input, rules, ...who });
  };
  const ofPlace =
    (read: PostDoc, channelId: string, comment?: string) =>
    (rules: ReviewRules) => {
      const { destinations } = read.state;
      if (!destinations.some((one) => one.channelId === channelId)) {
        throw ruleBroken("DestinationNotFound");
      }
      return actions.reviewDestination({
        ...{ channelId, comment, rules, ...who },
        contentHash: destinationFingerprint(read.state, channelId),
        verdict: comment === undefined ? "APPROVE" : "REQUEST_CHANGES",
      });
    };

  return {
    approve: (read) =>
      answered(read, true, ofPost(read), ({ status }) =>
        status === "APPROVED" ? "approved" : "waiting",
      ),
    requestChanges: (read, comment) =>
      answered(read, false, ofPost(read, comment), () => undefined),
    approveDestination: (read, channelId) =>
      answered(
        read,
        true,
        ofPlace(read, channelId),
        () => {
          const { deliveries } = work.post(read.id).state;
          const place = deliveries.find((one) => one.channelId === channelId);
          return place?.approved ? "approved" : "waiting";
        },
        channelId,
      ),
    requestDestinationChanges: (read, channelId, comment) =>
      answered(read, false, ofPlace(read, channelId, comment), () => undefined),
  };
}

/** The server's word for images that aren't copied, in the page's own words. */
function imagesWait(
  error: unknown,
  waits: () => string | null,
): Refused | undefined {
  if (!(error instanceof Refused) || error.code !== "PROBLEMS") return;
  const { problems } = error.more as { problems?: { code: string }[] };
  const missing = problems?.find(({ code }) => code === "image-not-copied") as
    | Problem
    | undefined;
  return missing && new Refused(waits() ?? missing.message, "REFUSED");
}
