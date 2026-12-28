/**
 * Before a post goes out: everything that has to hold, and then the start. The
 * order is in `docs/publishing.md`, "One look at a post".
 */
import {
  approvalState,
  approvedTooLateAt,
} from "../../../document-models/post/approval.js";
import { fingerprint } from "../../../document-models/post/fingerprint.js";
import { Post } from "../../../document-models/post/index.js";
import { blocking, problems, type ProblemCode } from "../../../lib/compose.js";
import { firstDeliveries, GRACE } from "../../../lib/deliveries.js";
import { channelsOf, modulesOf, rulesOf } from "../../../lib/publication.js";
import { sayOnce } from "../../../processors/post-index/patience.js";
import type { PublicationDocument } from "../permissions/find.js";
import { copyOf, sealedRow, withImagesOf } from "./copies.js";
import { missingImages, outsideImages } from "./images.js";
import type { SealedRow } from "./ledger.js";
import { neverNoted, proofOf } from "./proof.js";
import { shortened } from "./results.js";
import {
  ASK_AGAIN,
  changed,
  HELD_AGAIN,
  iso,
  nothing,
  type At,
  type HistoryOf,
  type Hold,
  type PostAction,
  type PublisherParts,
  type State,
  type Step,
} from "./step.js";
import { mayMoveBack } from "../replans.js";
import { MOVING_BACK, nameOf, troubleOf } from "./words.js";

const { actions } = Post;

/** So long, a history that can't be read is nobody's trouble. */
const LATE_IS_NEWS = 5 * 60_000;

/** The troubles of a channel, which stop no other place. */
const OF_THE_CHANNEL = new Set<ProblemCode>([
  "channel-gone",
  "channel-off",
  "channel-disconnected",
]);

/** Why the approvals aren't enough by today's rules. */
function reasonAgainst(
  state: State,
  rules: ReturnType<typeof rulesOf>,
): string | undefined {
  const { approved, missing } = approvalState(state, rules);
  if (approved) return undefined;
  if (missing === 0) return "A reviewer still asks for changes.";
  return `The rules or the members of the publication have changed since this was approved. By today's, ${missing} more ${missing === 1 ? "person has" : "people have"} to approve it.`;
}

export function createStart(parts: PublisherParts, hold: Hold) {
  const { ledger } = parts;

  /** Starts the publishing if it is time and everything holds. */
  async function startIfDue(at: At, historyOf: HistoryOf): Promise<At | Step> {
    const { post, publication } = at;
    const { id } = post.header;
    const state = post.state.global;
    const { schedule } = state;
    if (["PUBLISHED", "ARCHIVED"].includes(state.status)) return at;
    if (!schedule) return at;
    const slotAt = Date.parse(schedule.slotAt);
    if (Date.now() < slotAt) return nothing(slotAt);
    const held = await ledger.held(id);
    if (held && !held.passes && held.slot_at === schedule.slotAt) {
      return nothing();
    }
    if (mayMoveBack(at.driveId, id, schedule.slotAt)) {
      await hold(post, MOVING_BACK, true);
      return nothing(Date.now() + ASK_AGAIN);
    }
    const swap = await parts.settleSwap(id, publication);
    if (swap?.isDone === false) {
      await hold(post, swap.reason, true);
      return nothing(Date.now() + HELD_AGAIN);
    }
    // It may have another time by that.
    if (swap) return nothing(Date.now());

    const settings = publication.state.global;
    const rules = rulesOf(settings);
    const missed = async (
      reason: "NOT_APPROVED" | "TOO_LATE",
      ...before: PostAction[]
    ) => {
      const miss = actions.markMissed({ reason, at: iso() });
      await changed(at, [...before, miss]);
      await ledger.letGo(id);
      return nothing();
    };
    if (
      state.status !== "APPROVED" ||
      approvedTooLateAt(state, rules, schedule.slotAt) !== null
    ) {
      return missed("NOT_APPROVED");
    }
    if (Date.now() - slotAt > GRACE) return missed("TOO_LATE");

    const history = historyOf(at);
    if (!history) return nothing(Date.now() + ASK_AGAIN);
    if ("later" in history) {
      sayOnce("A post's history couldn't be read", `${id}: ${history.later}`);
      // It is late by now, so admins have to know. It goes on all the same.
      const isLate = Date.now() - slotAt > LATE_IS_NEWS;
      if (isLate) await hold(post, history.later, true);
      return nothing(Date.now() + ASK_AGAIN);
    }
    if (!history.ok) {
      await hold(post, history.reason, false);
      return nothing();
    }

    const reason =
      reasonAgainst(state, rules) ??
      (await problemsOf(state, publication, id)) ??
      (await imagesMissing(state, publication, id));
    if (reason) {
      // Its time has passed with it, so it is missed, too.
      const back = actions.returnToReview({
        ...{ reason: shortened(reason), at: iso() },
      });
      return missed("NOT_APPROVED", back);
    }
    return start(at);
  }

  /** What stops the whole post. Each reason says what to do. */
  async function problemsOf(
    state: State,
    publication: PublicationDocument,
    postId: string,
  ): Promise<string | undefined> {
    const settings = publication.state.global;
    const found = blocking(
      problems(state, modulesOf(settings), channelsOf(settings)),
    ).filter(({ code }) => !OF_THE_CHANNEL.has(code));
    if (found.length > 0) {
      return found
        .slice(0, 3)
        .map(({ channelId, message }) =>
          channelId === null
            ? message
            : `${nameOf(settings, channelId)}: ${message}`,
        )
        .join(" ");
    }
    // Only the blog needs one: `problems` has said so already if there is none.
    const isForBlog = state.destinations.some(
      ({ channelId }) => channelId === "blog",
    );
    if (!isForBlog || !state.slug) return undefined;
    const { id } = publication.header;
    if (await parts.addressTakenBy(id, state.slug, postId)) {
      return "Another post has this address already. Choose another one.";
    }
    return undefined;
  }

  /** Images that nobody can have approved, as there was no copy of them. */
  async function imagesMissing(
    state: State,
    publication: PublicationDocument,
    postId: string,
  ): Promise<string | undefined> {
    const all = state.destinations.map(({ channelId }) => channelId);
    const images = outsideImages(state, publication.state.global, all);
    const missing = await missingImages(
      ...([ledger, postId, images, state.approvedAt!] as const),
    );
    if (missing.length === 0) return undefined;
    // For the review that follows.
    await ledger.wantImages(postId, images);
    return `${missing.slice(0, 3).join(" ")} It has to be approved with its images.`;
  }

  /** Seals every place, and starts. Whatever a crash leaves is done again. */
  async function start(at: At): Promise<At> {
    const { post, publication } = at;
    const { id } = post.header;
    const state = post.state.global;
    const settings = publication.state.global;
    const moduleOf = modulesOf(settings);
    const round = state.publishRound + 1;
    const places = firstDeliveries(state.destinations, moduleOf);
    const rows = await ledger.rowsOf(id);
    /** That nothing is out there from an earlier round either. */
    const proofFor = (channelId: string) => {
      const row = rows.find(({ channel_id }) => channel_id === channelId);
      return row
        ? proofOf(row)
        : neverNoted({ rows, roundsBefore: state.publishRound });
    };
    const images = await ledger.imagesOf(id);
    const sealed = state.destinations
      .filter(({ channelId }) => moduleOf(channelId))
      .map(({ channelId }): SealedRow => {
        const made = copyOf(state, settings, channelId, state.approvedAt!);
        const { copy } = withImagesOf(made, images);
        return sealedRow(state, id, channelId, { round, number: 1 }, copy);
      });
    await ledger.seal(sealed);
    const rules = rulesOf(settings);
    const started = await changed(at, [
      actions.startPublishing({
        deliveries: places.map(({ channelId, status }) => {
          const error = troubleOf(settings, channelId);
          // Without a proof, the next look asks a person instead.
          return error && proofFor(channelId)
            ? { channelId, status: "FAILED", error }
            : { channelId, status };
        }),
        contentHash: fingerprint(state),
        rules: { ...rules, reviewers: [...rules.reviewers] },
        at: iso(),
      }),
    ]);
    await ledger.letGo(id);
    return started;
  }

  return { startIfDue };
}
