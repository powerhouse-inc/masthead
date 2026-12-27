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
import type { Ledger, NewRow, Row, SealedRow } from "./ledger.js";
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
  type Flight,
  type PostAction,
  type PublicationState,
  type PublisherParts,
  type State,
  type Step,
} from "./step.js";
import {
  BLOG_SILENT,
  isEarlierOut,
  LONG_IN_LINE,
  LOST_NOTES,
  mayBeOut,
  nameOf,
  NEVER_CAME_BACK,
  OTHERS_TOOK_LONG,
  tooLate,
  whereToLook,
} from "./words.js";

const { actions } = Post;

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

/** What is said of a place that is left out, if it may be out all the same. */
export const noteOf = (
  publication: PublicationState,
  row: Row | undefined,
): { error?: string } =>
  row && isDoubtful(row) ? { error: mayBeOut(publication, row) } : {};

/** Whether anything of this post may be out on the channel, or an old version is. */
const isDoubtful = (row: Row) => row.unsure || isEarlierOut(row);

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
 * What the post itself leaves out once nothing can point to its article any
 * more, said before it does: it would forget what may be out.
 */
export const leftOutWithNote = (
  state: State,
  publication: PublicationState,
  rows: readonly Row[],
): PostAction[] =>
  state.deliveries.flatMap((delivery) => {
    const { channelId, approved } = delivery;
    const row = rows.find((one) => one.channel_id === channelId);
    const role = state.destinations.find(
      (one) => one.channelId === channelId,
    )?.role;
    const isLeftOut =
      role !== undefined &&
      pointsToMain(role) &&
      (isPending(delivery) || (!approved && !isFinal(delivery)));
    return isLeftOut && row && isDoubtful(row)
      ? [
          record(channelId, row, {
            status: "SKIPPED",
            ...noteOf(publication, row),
          }),
        ]
      : [];
  });

/** Whether nobody can be sure from now on, and since which try. */
function doubtOf(row: Row, result: Known) {
  const unsure = isUnsure(row, result);
  const since = row.unsure_since ?? row.handed_at;
  return { unsure, unsure_since: unsure ? since : null };
}

/** A row for another try, after a result that lets there be one. */
export function renewed(
  row: Row,
  result: Known | undefined,
  again: Meaning["again"],
): Partial<Row> {
  const doubt: Partial<Row> = result ? doubtOf(row, result) : {};
  const unsure = doubt.unsure ?? row.unsure;
  // The engine keeps a refusal under its id, and gives only that back.
  const isNewId = result?.kind === "refused" && !unsure;
  return {
    ...{ state: "ready", token: null, noted: true, ...doubt },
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
      const lost: Known = { kind: "unclear", reason: LOST_NOTES };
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

export function createSettle(
  { ledger }: PublisherParts,
  { isFlying, begunAt }: Flight,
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
    return changed(at, [actions.recordDelivery({ ...skipped, ...who })]);
  }

  /**
   * Why nobody waits any longer for what this process has handed over. One that
   * comes back later finds another row, so it can't start any more, and changes
   * nothing but that it says what is out.
   */
  function whyOver(row: Row, settings: PublicationState): Known | undefined {
    if (row.state !== "handed" || !isFlying(row)) return undefined;
    const since = begunAt(row);
    if (since !== undefined) {
      const reason = row.channel_id === "blog" ? BLOG_SILENT : NEVER_CAME_BACK;
      const isOver = Date.now() - since > NO_ANSWER;
      return isOver ? { kind: "unclear", reason } : undefined;
    }
    const due = Date.parse(row.due_at ?? row.handed_at ?? "");
    return Date.now() - due > GRACE
      ? { kind: "stopped", reason: tooLate(settings, due, OTHERS_TOOK_LONG) }
      : undefined;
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
    const after: [Row, Partial<Row>][] = [];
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
        const free = { state: "ready", token: null, noted: true } as const;
        row = await ledger.change(row, free);
        if (!row) continue;
      }
      const over = whyOver(row, settings);
      if (over) {
        row = await ledger.change(row, {
          ...{ state: "known", result: JSON.stringify(over) },
          ...{ known_at: iso(), noted: false },
        });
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
        const isInLine = isFlying(row) && begunAt(row) === undefined;
        if (status !== "SENDING") {
          // Only an older post says so, for example from a backup.
          steps.push(record(channelId, row, { status: "SENDING" }));
        } else if (since > NO_ANSWER && isInLine && !delivery.error) {
          const error = LONG_IN_LINE;
          steps.push(record(channelId, row, { status, error }));
        }
      } else if (result) {
        const meaning = meaningOf(row, result, row.known_at ?? iso(), {
          isAwaited: isAwaited(state, settings, channelId),
          channel: nameOf(settings, channelId),
          where: whereToLook(settings, row),
          isBlog: channelId === "blog",
        });
        // Of an earlier round: before anything else goes, a person looks.
        const isEarlier = isUntold(row) && delivery.approved;
        const isNew = status === "SENDING" || isEarlier;
        // Nobody waited for it any more, and now it is known after all.
        const isLate = status === "UNCLEAR" && !row.noted;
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
                ? { status: "SKIPPED", ...noteOf(settings, row) }
                : { ...meaning, at: outAt(row, meaning) },
            ),
          );
          after.push([
            row,
            meaning.again && !isOver
              ? renewed(row, result, meaning.again)
              : { noted: true, ...doubtOf(row, result) },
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
        } else if (!row.noted && !isUntold(row)) {
          // The post says it already, and a crash came right after that.
          after.push([row, { noted: true, ...doubtOf(row, result) }]);
          continue;
        }
      }
      const isOpen =
        isPending(delivery) || (status === "SENDING" && row.state === "ready");
      if (isOpen && pointsToMain(role) && isOff) {
        const note = noteOf(settings, row);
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
