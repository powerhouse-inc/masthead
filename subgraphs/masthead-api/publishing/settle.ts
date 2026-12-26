/**
 * Brings the post and what the ledger knows together, before anything new goes
 * out: results are written into the post, and what a crash has left is finished.
 */
import { textAndMedia } from "../../../document-models/post/fingerprint.js";
import { Post } from "../../../document-models/post/index.js";
import { pointsToMain } from "../../../document-models/shared/checks.js";
import { isWithdrawn, waitsForLink } from "../../../lib/deliveries.js";
import { modulesOf } from "../../../lib/publication.js";
import { noteReconnect } from "../engine/connections.js";
import { logFailure } from "../errors.js";
import type { NewRow, Row } from "./ledger.js";
import { isUnsure, meaningOf, type Known, type Meaning } from "./results.js";
import {
  changed,
  isFinal,
  isPending,
  iso,
  NO_ANSWER,
  record,
  resultIn,
  type At,
  type PostAction,
  type PublicationState,
  type PublisherParts,
  type State,
  type Step,
} from "./step.js";
import { LONG_ON_ITS_WAY, LOST_NOTES, nameOf, whereToLook } from "./words.js";

const { actions } = Post;

/** Whether a place can't go without the main post's link. */
const needsLink = (
  state: State,
  publication: PublicationState,
  place: State["destinations"][number],
) =>
  waitsForLink(place, modulesOf(publication)) ||
  // A copy that names no main address, but has a {link} in its text.
  (pointsToMain(place.role) &&
    textAndMedia(state, place).text.includes("{link}"));

/** Whether teasers or copies wait for this place's link. */
export const isAwaited = (
  state: State,
  publication: PublicationState,
  channelId: string,
): boolean =>
  state.destinations.some(
    (one) => one.channelId === channelId && one.role === "MAIN",
  ) &&
  state.destinations.some(
    (one) =>
      needsLink(state, publication, one) &&
      state.deliveries.some(
        (delivery) =>
          delivery.channelId === one.channelId && !isFinal(delivery),
      ),
  );

/** A row for another try, after a result that lets there be one. */
export function renewed(
  row: Row,
  result: Known | undefined,
  again: Meaning["again"],
): Partial<Row> {
  const unsure = result ? isUnsure(row, result) : row.unsure;
  // The engine keeps a refusal under its id, and gives only that back.
  const isNewId = result?.kind === "refused" && !unsure;
  return {
    ...{ state: "ready", token: null, noted: true, unsure },
    not_before: again?.notBefore ?? null,
    // Without it, a person wants it: they get all the tries once more.
    failures: again ? row.failures + 1 : 0,
    ...(isNewId && {
      ...{ delivery_id: crypto.randomUUID(), account: null, connection: null },
    }),
  };
}

interface Around {
  /** Whether this process is busy with it, outside the locks. */
  isFlying: (row: Row) => boolean;
  /** Asks what became of it. Hold no lock. */
  ask: (row: Row) => Promise<boolean>;
}

export function createSettle(
  { ledger }: PublisherParts,
  { isFlying, ask }: Around,
) {
  /** The end of an article that somebody took off the blog before a crash. */
  async function offBlog(at: At, rows: Row[]): Promise<At> {
    const row = rows.find(({ channel_id }) => channel_id === "blog");
    const { offBlogAt, deliveries, publishRound } = at.post.state.global;
    if (!row || row.round !== publishRound) return at;
    if (row.off_at === null) {
      if (offBlogAt) {
        await ledger.change(row, { off_at: offBlogAt, noted: true });
      }
      return at;
    }
    const delivery = deliveries.find(({ channelId }) => channelId === "blog");
    if (offBlogAt || !delivery || !row.off_by) return at;
    const who = { by: { id: row.off_by }, at: iso() };
    if (delivery.status === "SENT") {
      return changed(at, [actions.takeOffBlog(who)]);
    }
    if (isFinal(delivery)) return at;
    // Its site didn't show it yet, so it never counted as sent.
    const { channelId, attempts } = delivery;
    const skipped = { channelId, status: "SKIPPED", attempts } as const;
    return changed(at, [actions.recordDelivery({ ...skipped, ...who })]);
  }

  /** The rows of this round. A delivery without one gets it here. */
  async function rowsFor(at: At, rows: Row[]): Promise<Row[]> {
    const { header, state } = at.post;
    const { publishRound: round, deliveries } = state.global;
    const inRound = (all: Row[]) => all.filter((row) => row.round === round);
    const missing = deliveries.filter(
      (delivery) =>
        !isFinal(delivery) &&
        !inRound(rows).some((row) => row.channel_id === delivery.channelId),
    );
    if (missing.length === 0) return inRound(rows);
    await ledger.begin(
      missing.map(({ channelId, status, attempts }): NewRow => {
        const lost: Known = { kind: "unclear", reason: LOST_NOTES };
        return {
          ...{ post_id: header.id, channel_id: channelId, round },
          publication_id: at.publication.header.id,
          delivery_id: crypto.randomUUID(),
          sends: attempts,
          // Nobody can say any more whether it was handed over.
          ...(status === "SENDING" && {
            ...{ state: "known", noted: false, known_at: iso() },
            result: JSON.stringify(lost),
          }),
        };
      }),
    );
    return inRound(await ledger.rowsOf(header.id));
  }

  /**
   * Brings the post and the rows together: what is known goes into the post,
   * what a crash has left is asked for, and what waits for nothing ends.
   */
  async function settled(
    at: At,
    rows: Row[],
    step: Step,
  ): Promise<{ at: At; rows: Row[] }> {
    const state = at.post.state.global;
    const settings = at.publication.state.global;
    const steps: PostAction[] = [];
    const after: [Row, Partial<Row>][] = [];
    const kept: Row[] = [];
    const isOff = isWithdrawn(state);
    for (const delivery of state.deliveries) {
      const { channelId, status } = delivery;
      let row = rows.find(({ channel_id }) => channel_id === channelId);
      if (!row || isFinal(delivery)) {
        if (row && !row.noted) after.push([row, { noted: true }]);
        continue;
      }
      if (row.state === "claimed" && !isFlying(row)) {
        // Whoever had claimed it is gone, and never handed it over.
        const free = { state: "ready", token: null, noted: true } as const;
        row = await ledger.change(row, free);
        if (!row) continue;
      }
      const seen = row;
      const role = state.destinations.find(
        (one) => one.channelId === channelId,
      )!.role;
      const result = row.state === "known" ? resultIn(row) : undefined;
      if (row.state === "handed") {
        if (!isFlying(row)) {
          const deliveryId = row.delivery_id;
          step.tasks.push({ deliveryId, run: () => ask(seen) });
        }
        const since = Date.now() - Date.parse(row.handed_at ?? "");
        if (status !== "SENDING") {
          // Only an older post says so, for example from a backup.
          steps.push(record(channelId, row, { status: "SENDING" }));
        } else if (since > NO_ANSWER && isFlying(row) && !delivery.error) {
          const error = LONG_ON_ITS_WAY;
          steps.push(record(channelId, row, { status, error }));
        }
      } else if (result) {
        const meaning = meaningOf(row, result, row.known_at ?? iso(), {
          isAwaited: isAwaited(state, settings, channelId),
          channel: nameOf(settings, channelId),
          where: whereToLook(settings, row),
        });
        const isNew = status === "SENDING";
        if (isNew || (isPending(delivery) && result.kind === "sent")) {
          if (result.kind === "refused" && result.reconnect) {
            await noteReconnect(at.publication, channelId).catch(
              // The next refusal notes it. This result can't wait for that.
              (error: unknown) =>
                logFailure(`Channel ${channelId} can't be marked`, error),
            );
          }
          const isOver =
            meaning.again !== undefined && pointsToMain(role) && isOff;
          steps.push(
            record(channelId, row, isOver ? { status: "SKIPPED" } : meaning),
          );
          after.push([
            row,
            meaning.again && !isOver
              ? renewed(row, result, meaning.again)
              : { noted: true, unsure: isUnsure(row, result) },
          ]);
          continue;
        }
        if (isPending(delivery) && !(pointsToMain(role) && isOff)) {
          // By itself after a crash, or because somebody wants it.
          row = await ledger.change(row, renewed(row, result, meaning.again));
          if (!row) continue;
        } else if (
          status === "NEEDS_ACTION" &&
          result.kind === "sent" &&
          !isAwaited(state, settings, channelId)
        ) {
          // It is out, and nobody needs its link any more.
          steps.push(record(channelId, row, { status: "SENT" }));
        }
      }
      const isOpen =
        isPending(delivery) || (status === "SENDING" && row.state === "ready");
      if (isOpen && pointsToMain(role) && isOff) {
        steps.push(record(channelId, row, { status: "SKIPPED" }));
      }
      kept.push(row);
    }
    at = await changed(at, steps);
    for (const [row, to] of after) {
      const next = await ledger.change(row, to);
      if (next) kept.push(next);
    }
    return { at, rows: kept };
  }

  return { offBlog, rowsFor, settled };
}
