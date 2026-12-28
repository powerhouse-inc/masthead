/**
 * Brings the post and what the ledger knows together, before anything new goes
 * out: results are written into the post, and what a crash has left is finished.
 */
import { destinationFingerprint } from "../../../document-models/post/fingerprint.js";
import { Post } from "../../../document-models/post/index.js";
import { pointsToMain } from "../../../document-models/shared/checks.js";
import { GRACE, isWithdrawn } from "../../../lib/deliveries.js";
import { modulesOf } from "../../../lib/publication.js";
import { noteReconnect } from "../engine/connections.js";
import { logFailure } from "../errors.js";
import { dueOf, needsLink } from "./due.js";
import type { Change, Ledger, NewRow, Row, SealedRow } from "./ledger.js";
import {
  neverHanded,
  neverNoted,
  noted,
  proofOf,
  ready,
  standingOf,
  type Guarded,
  type NeverOut,
} from "./proof.js";
import {
  isUnsure,
  meaningOf,
  type Again,
  type Known,
  type Meaning,
} from "./results.js";
import {
  changed,
  isFinal,
  isPending,
  iso,
  NO_ANSWER,
  record,
  resultIn,
  SECOND,
  type At,
  type Delivery,
  type Flight,
  type LeftOut,
  type PostAction,
  type PublicationState,
  type PublisherParts,
  type State,
  type Step,
} from "./step.js";
import {
  BLOG_LEFT_OUT,
  BLOG_SILENT,
  longInLine,
  LOST_NOTES,
  mayBeOut,
  nameOf,
  NEVER_CAME_BACK,
  NO_ANSWER_TEXT,
  OTHERS_TOOK_LONG,
  tooLate,
  whereToLook,
} from "./words.js";

const { actions } = Post;

/** So long, an answer about a delivery can take before nobody waits for it. */
const ASKING_LIMIT = 120 * SECOND;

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
      needsLink(state, modulesOf(publication), one) &&
      state.deliveries.some(
        (delivery) =>
          delivery.channelId === one.channelId && !isFinal(delivery),
      ),
  );

/** Whether the blog has the article that the other places point to. */
export const isBlogMain = ({ destinations }: State): boolean =>
  destinations.some(
    ({ channelId, role }) => channelId === "blog" && role === "MAIN",
  );

/** What is said of a place that is left out, unless it certainly isn't out. */
export const noteOf = (
  publication: PublicationState,
  row: Row,
  proof: NeverOut | undefined,
): LeftOut => (proof ? { proof } : { error: mayBeOut(publication, row) });

/**
 * Whether the row has something from an earlier round that the post doesn't say
 * yet. This round has sent nothing there.
 */
export const isUntold = (row: Row): boolean =>
  !row.noted &&
  row.sends === 0 &&
  row.state === "known" &&
  ["unclear", "earlier"].includes(resultIn(row)?.kind ?? "");

/**
 * Whether the row has a doubt that the post doesn't say yet, because the result
 * has come in, or a call has ended, after the post has last said something.
 */
const isNews = (row: Row, delivery: Delivery): boolean =>
  !row.noted &&
  row.state === "known" &&
  delivery.status !== "NEEDS_ACTION" &&
  resultIn(row)?.kind === "unclear" &&
  Date.parse(row.known_at ?? "") > Date.parse(delivery.at);

/** What the post itself leaves out once there is nothing to point to. */
const LEFT_OUT: string[] = [
  "WAITING",
  "QUEUED",
  "FAILED",
  "NEEDS_ACTION",
  "NEEDS_APPROVAL",
];
const isLeftOutWithBlog = (_: string, { status }: Delivery) =>
  LEFT_OUT.includes(status);
/** The same if it is the main place that is left out. */
export const isLeftOutWithMain = (role: string, { status }: Delivery) =>
  role === "TEASER" ? LEFT_OUT.includes(status) : status === "WAITING";

/**
 * What the post itself leaves out once nothing can point to its article any
 * more, said before it does: it would forget what may be out.
 */
export const leftOutWithNote = (
  state: State,
  publication: PublicationState,
  rows: readonly Row[],
  isLeftOut: (role: string, delivery: Delivery) => boolean = isLeftOutWithBlog,
): PostAction[] =>
  state.deliveries.flatMap((delivery) => {
    const { channelId } = delivery;
    const row = rows.find((one) => one.channel_id === channelId);
    const role = state.destinations.find(
      (one) => one.channelId === channelId,
    )?.role;
    const isLeft =
      role !== undefined && pointsToMain(role) && isLeftOut(role, delivery);
    return isLeft && row && !proofOf(row)
      ? [
          record(channelId, row, {
            status: "SKIPPED",
            ...noteOf(publication, row, undefined),
          }),
        ]
      : [];
  });

/** From now on nobody can be sure, and since which try. */
const doubtOf = (row: Row, result: Known) =>
  isUnsure(row, result)
    ? {
        unsure: true as const,
        unsure_since: row.unsure_since ?? row.handed_at,
      }
    : {};

/** A row for another try, after a result that lets there be one. */
export function renewed(
  row: Row,
  result: Known,
  again: Again | undefined,
  by: NeverOut | Guarded,
): Change {
  // The engine keeps a refusal under its id, and gives only that back.
  const isNewId = result.kind === "refused" && !row.unsure;
  return {
    ...{ state: ready(by), token: null, noted: true },
    ...doubtOf(row, result),
    not_before: again?.notBefore ?? null,
    // Otherwise it stays as it is: no failure makes a place due anew.
    ...(again?.dueAt !== undefined && { due_at: again.dueAt }),
    // Without it, a person wants it: they get all the tries once more.
    failures: again ? row.failures + 1 : 0,
    ...(isNewId && {
      ...{ delivery_id: crypto.randomUUID(), account: null, connection: null },
    }),
  };
}

/**
 * The copy that was sealed for this start. An earlier try to seal can have come
 * through late, but it is older, and what comes after the start isn't for it.
 */
function copyOfStart(
  copies: readonly SealedRow[],
  channelId: string,
  hash: string,
  startedAt: string | null,
): SealedRow | undefined {
  return copies
    .filter((one) => one.channel_id === channelId && one.content_hash === hash)
    .filter((one) => startedAt !== null && one.sealed_at <= startedAt)
    .toSorted((a, b) => (a.sealed_at < b.sealed_at ? 1 : -1))
    .at(0);
}

/** When it went out, as far as that can be. Otherwise the present. */
function outAt(row: Row, { at }: Meaning): string | undefined {
  if (at === undefined) return undefined;
  const time = Math.max(Date.parse(at), Date.parse(row.handed_at ?? at));
  return time < Date.now() ? iso(time) : undefined;
}

/** The rows of this round. A delivery without one gets it here. */
export async function rowsFor(
  ledger: Ledger,
  at: Pick<At, "post" | "publication">,
  rows: readonly Row[],
): Promise<Row[]> {
  const { header, state } = at.post;
  const { publishRound: round, deliveries } = state.global;
  const inRound = (all: readonly Row[]) =>
    all.filter((row) => row.round === round);
  const never = neverNoted({ rows, roundsBefore: round - 1 });
  const missing = deliveries.filter(
    (delivery) =>
      !isFinal(delivery) &&
      !inRound(rows).some((row) => row.channel_id === delivery.channelId),
  );
  if (missing.length === 0) return inRound(rows);
  const copies = await ledger.copiesOf(header.id, round);
  const moduleOf = modulesOf(at.publication.state.global);
  await ledger.begin(
    missing.map(({ channelId, status, attempts }): NewRow => {
      // Whatever was handed over or asked about had a row.
      const wasTried =
        attempts > 0 || status === "SENDING" || status === "UNCLEAR";
      const start =
        never && !wasTried
          ? { state: ready(never) }
          : status === "NEEDS_ACTION" && attempts > 0
            ? // The post itself says that it is out, and only its link is missing.
              noted({ kind: "sent" })
            : noted({ kind: "unclear", reason: LOST_NOTES });
      const content_hash = destinationFingerprint(state.global, channelId);
      const started = state.global.publishingStartedAt ?? null;
      const mine = [copies, channelId, content_hash, started] as const;
      const due = dueOf(state.global, channelId, [], moduleOf);
      return {
        ...{ content_hash, copy_id: copyOfStart(...mine)?.id ?? null },
        due_at: due === null ? null : iso(due),
        ...{ post_id: header.id, channel_id: channelId, round },
        publication_id: at.publication.header.id,
        delivery_id: crypto.randomUUID(),
        sends: attempts,
        ...start,
        // The post says that already, so a person's word on it counts.
        ...(status === "UNCLEAR" && { noted: true, unsure: true }),
      };
    }),
  );
  return inRound(await ledger.rowsOf(header.id));
}

export function createSettle(
  { ledger }: PublisherParts,
  { isFlying, begunAt, askedAt, inLine }: Flight,
  /** Asks what became of a delivery. Hold no lock. */
  ask: (row: Row) => Promise<boolean>,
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
    const state = at.post.state.global;
    const delivery = deliveries.find(({ channelId }) => channelId === "blog");
    if (offBlogAt || !delivery || !row.off_by) return at;
    const who = { by: { id: row.off_by }, at: iso() };
    if (delivery.status === "SENT") {
      const settings = at.publication.state.global;
      const inRound = rows.filter(({ round }) => round === publishRound);
      return changed(at, [
        ...(isBlogMain(state) ? leftOutWithNote(state, settings, inRound) : []),
        actions.takeOffBlog(who),
      ]);
    }
    if (isFinal(delivery)) return at;
    // Its site didn't show it yet, so it never counted as sent.
    const { channelId, attempts } = delivery;
    const skipped = { channelId, status: "SKIPPED", attempts } as const;
    const error = proofOf(row) ? undefined : BLOG_LEFT_OUT;
    const settings = at.publication.state.global;
    const inRound = rows.filter(({ round }) => round === publishRound);
    return changed(at, [
      ...(isBlogMain(state)
        ? leftOutWithNote(state, settings, inRound, isLeftOutWithMain)
        : []),
      actions.recordDelivery({ ...skipped, error, ...who }),
    ]);
  }

  /**
   * Why nobody waits any longer for what this process is busy with. One that
   * comes back later finds another row, so it can't start any more, and changes
   * nothing but that it says what is out, or may be.
   *
   * Only what certainly waits in line ends as "not sent". Whatever has begun, or
   * is only being asked about, may be out, however late it is.
   */
  function whyOver(row: Row, settings: PublicationState): Change | undefined {
    if (row.state !== "handed" || !isFlying(row)) return undefined;
    const isBlog = row.channel_id === "blog";
    const waiting = inLine(row);
    if (waiting) {
      const due = Date.parse(row.due_at ?? row.handed_at ?? "");
      if (Date.now() - due <= GRACE) return undefined;
      const reason = tooLate(settings, due, OTHERS_TOOK_LONG);
      return noted({ kind: "stopped", reason }, waiting);
    }
    const since = begunAt(row);
    if (since !== undefined && Date.now() - since > NO_ANSWER) {
      const reason = isBlog ? BLOG_SILENT : NEVER_CAME_BACK;
      return noted({ kind: "unclear", reason });
    }
    const asked = askedAt(row);
    const handed = row.handed_at === null ? 0 : Date.parse(row.handed_at);
    if (
      asked !== undefined &&
      Date.now() - asked > ASKING_LIMIT &&
      Date.now() - handed > NO_ANSWER
    ) {
      const reason = isBlog ? BLOG_SILENT : NO_ANSWER_TEXT;
      return noted({ kind: "unclear", reason });
    }
    return undefined;
  }

  /**
   * Brings the post and the rows together: what is known goes into the post,
   * what a crash has left is asked for, and what waits for nothing ends. Gives
   * all rows, as teasers go by that of their main post.
   */
  async function settled(
    at: At,
    rows: Row[],
    step: Step,
  ): Promise<{ at: At; rows: Row[] }> {
    const state = at.post.state.global;
    const settings = at.publication.state.global;
    const steps: PostAction[] = [];
    const after: [Row, Change][] = [];
    const kept: Row[] = [];
    const isOff = isWithdrawn(state);
    for (const delivery of state.deliveries) {
      const { channelId, status } = delivery;
      let row = rows.find(({ channel_id }) => channel_id === channelId);
      if (!row) continue;
      if (isFinal(delivery)) {
        if (row.noted) kept.push(row);
        else after.push([row, { noted: true }]);
        continue;
      }
      if (row.state === "claimed" && !isFlying(row)) {
        // Whoever had claimed it is gone, and never handed it over.
        const state = ready(neverHanded(row));
        row = await ledger.change(row, { state, token: null, noted: true });
        if (!row) continue;
      }
      const over = whyOver(row, settings);
      if (over) {
        row = await ledger.change(row, over);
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
        const waiting = isFlying(row) && inLine(row);
        if (status !== "SENDING") {
          // Only an older post says so, for example from a backup.
          steps.push(record(channelId, row, { status: "SENDING" }));
        } else if (since > NO_ANSWER && waiting && !delivery.error) {
          const error = longInLine(row.unsure);
          steps.push(record(channelId, row, { status, error }));
        }
      } else if (result) {
        const meaning = meaningOf(row, result, row.known_at ?? iso(), {
          isAwaited: isAwaited(state, settings, channelId),
          channel: nameOf(settings, channelId),
          where: whereToLook(settings, row),
          isBlog: channelId === "blog",
        });
        // Of an earlier round, or of a call that has ended only now: before
        // anything else goes, a person looks.
        const isDoubt = isUntold(row) || isNews(row, delivery);
        const standing = standingOf(row);
        const isNew =
          status === "SENDING" ||
          (isDoubt && delivery.approved) ||
          (isPending(delivery) && !standing && !(pointsToMain(role) && isOff));
        // Nobody waited for it any more, and now it is known after all.
        const isLate =
          (status === "UNCLEAR" || status === "FAILED") && !row.noted;
        const isOut = (isPending(delivery) || isLate) && result.kind === "sent";
        if (isNew || isOut) {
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
            record(
              channelId,
              row,
              isOver
                ? { status: "SKIPPED", ...noteOf(settings, row, proofOf(row)) }
                : { ...meaning, at: outAt(row, meaning) },
            ),
          );
          after.push([
            row,
            meaning.again && !isOver
              ? renewed(row, result, meaning.again, meaning.proof)
              : { noted: true, ...doubtOf(row, result) },
          ]);
          continue;
        }
        if (isPending(delivery) && standing && !(pointsToMain(role) && isOff)) {
          // By itself after a crash, or because somebody wants it.
          const to = renewed(row, result, meaning.again, standing);
          row = await ledger.change(row, to);
          if (!row) continue;
        } else if (
          status === "NEEDS_ACTION" &&
          result.kind === "sent" &&
          !isAwaited(state, settings, channelId)
        ) {
          // It is out, and nobody needs its link any more.
          steps.push(record(channelId, row, { status: "SENT" }));
        } else if (!row.noted && !isUntold(row)) {
          // The post says it already, and a crash came right after that.
          after.push([row, { noted: true, ...doubtOf(row, result) }]);
          continue;
        }
      }
      const isOpen =
        isPending(delivery) || (status === "SENDING" && row.state === "ready");
      if (isOpen && pointsToMain(role) && isOff) {
        const note = noteOf(settings, row, proofOf(row));
        steps.push(record(channelId, row, { status: "SKIPPED", ...note }));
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

  return { offBlog, settled };
}
