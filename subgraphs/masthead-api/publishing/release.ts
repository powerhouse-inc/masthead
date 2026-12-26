/**
 * What may go out now of a post that has started. `decisionOn` says it for one
 * place, and `release` does it: it claims a delivery, or writes why it can't go.
 */
import { destinationApprovalState } from "../../../document-models/post/approval.js";
import { destinationFingerprint } from "../../../document-models/post/fingerprint.js";
import { pointsToMain } from "../../../document-models/shared/checks.js";
import { moduleById } from "../../../integrations/registry.js";
import { GRACE, releasable, releaseTime } from "../../../lib/deliveries.js";
import { modulesOf, rulesOf } from "../../../lib/publication.js";
import { logFailure } from "../errors.js";
import {
  copyOf,
  inputOf,
  isComplete,
  LinkLeft,
  sealedRow,
  takesLink,
  withFiles,
  withImagesOf,
  type Copy,
} from "./copies.js";
import type { Wanted } from "./files.js";
import type { FileRow, ImageRow, Row, SealedRow } from "./ledger.js";
import {
  ASK_AGAIN,
  changed,
  inLineAgain,
  isFinal,
  isPending,
  iso,
  NO_ANSWER,
  record,
  SECOND,
  type At,
  type Delivery,
  type Hold,
  type IsOn,
  type Moment,
  type PostAction,
  type PublicationState,
  type PublisherParts,
  type State,
  type Step,
  type Task,
} from "./step.js";
import {
  ANOTHER_TEXT,
  LOST_COPY,
  NO_ANSWER_TEXT,
  NO_LINK_COMES,
  NOT_APPROVED_NOW,
  NOT_HANDED_OVER,
  NOT_PUBLIC,
  NOT_READY,
  NOTHING_POSTED,
  tooLate,
  troubleOf,
  whereToLook,
} from "./words.js";

/** So long, nobody needs to know that it isn't there. */
const ENGINE_STARTS = 120 * SECOND;

// ── the decision ──────────────────────────────────────────────────────────

/** What is known of a place whose row is `ready` and whose copy is whole. */
export interface Place {
  /** With what a crash has left in line again: see `inLineAgain`. */
  state: State;
  delivery: Delivery;
  /** Whether the post itself still says that it is on its way. */
  isTaken: boolean;
  row: Pick<Row, "unsure" | "not_before">;
  copy: Copy;
  settings: PublicationState;
  /** Why its channel can't be used right now. */
  trouble: string | undefined;
  isOn: IsOn;
  /** Where files are served, without a slash at the end. */
  mediaBase: string;
  now: number;
}

export type Decision =
  /** Not now. With a reason, the post says it. */
  | { kind: "wait"; reason?: string }
  /** Not by itself any more. */
  | { kind: "fail"; reason: string }
  /** A person publishes it by hand. */
  | { kind: "ask" }
  /** It goes out now, like this. It was `due` then. */
  | { kind: "claim"; input: ReturnType<typeof inputOf>; due: number };

const wait: Decision = { kind: "wait" };
const fail = (reason: string): Decision => ({ kind: "fail", reason });

/** The next thing for one place. Pure, so that it is the same after a crash. */
export function decisionOn(place: Place): Decision {
  const { state, delivery, row, copy, settings, now } = place;
  const { channelId, status } = delivery;
  const moduleOf = modulesOf(settings);
  const from = releaseTime(state, channelId, moduleOf);
  const main = mainOf(state);
  if (!releasable(state, moduleOf, new Date(now)).includes(channelId)) {
    const isStranded = main?.status === "SKIPPED" && status === "QUEUED";
    return isStranded && from === null ? fail(NO_LINK_COMES) : wait;
  }
  if (row.not_before !== null && row.not_before > iso(now)) return wait;
  // It was claimed again and again, and never got further.
  if (place.isTaken && now - Date.parse(delivery.at) > NO_ANSWER) {
    // Before a repeat the engine is asked, and it hasn't said anything.
    return fail(row.unsure ? NO_ANSWER_TEXT : NOT_HANDED_OVER);
  }
  if (place.trouble) return fail(place.trouble);

  const link = main?.status === "SENT" ? (main.url ?? undefined) : undefined;
  const isPointing = pointsToMain(copy.role);
  if (isPointing && takesLink(copy) && link === undefined) {
    // A copy that names no main address, and has a {link} all the same.
    return main && !isFinal(main) ? wait : fail(NO_LINK_COMES);
  }
  const kind = moduleById(copy.moduleId)?.delivery.kind;
  const hasFiles = copy.media.length + copy.images.length > 0;
  if (hasFiles && kind === "piece" && !place.mediaBase.startsWith("https://")) {
    return fail(`${NOT_PUBLIC} ${NOTHING_POSTED}`);
  }
  let input: ReturnType<typeof inputOf>;
  try {
    input = inputOf(copy, isPointing ? link : undefined, place.mediaBase);
  } catch (error) {
    if (!(error instanceof LinkLeft)) throw error;
    return fail(NO_LINK_COMES);
  }
  if (kind === "handoff") return { kind: "ask" };
  const off = kind === "piece" && !place.isOn.ok ? place.isOn.reason : null;
  const due = dueSince(from, place);
  if (now - due > GRACE) {
    const why =
      off === null ? undefined : `the workflow engine was off: ${off}`;
    return fail(tooLate(settings, due, why));
  }
  if (off === null) return { kind: "claim", input, due };
  // It starts by itself, a little later than Masthead.
  return now - due > ENGINE_STARTS ? { kind: "wait", reason: off } : wait;
}

/**
 * Its time, or when a person or the channel last wanted it to go. Once it was
 * claimed, the row has kept that, and the delivery's date is the claim's.
 */
const dueSince = (
  from: number | null,
  { row, delivery, isTaken }: Omit<Place, "copy">,
) =>
  Math.max(
    from ?? 0,
    Date.parse(row.not_before ?? "") || 0,
    isTaken ? 0 : Date.parse(delivery.at),
  );

/** The same if its copy can't be made ready, because something is broken. */
export function whenBroken(place: Omit<Place, "copy">): Decision {
  const { state, delivery, settings, now } = place;
  const from = releaseTime(state, delivery.channelId, modulesOf(settings));
  const waits = now - dueSince(from, place);
  if (from === null || waits <= ENGINE_STARTS) return wait;
  return waits > NO_ANSWER
    ? fail(`${NOTHING_POSTED} ${NOT_READY}`)
    : { kind: "wait", reason: NOT_READY };
}

const mainOf = ({ destinations, deliveries }: State): Delivery | undefined =>
  deliveries.find(({ channelId }) =>
    destinations.some(
      (one) => one.channelId === channelId && one.role === "MAIN",
    ),
  );

// ── what comes of it ──────────────────────────────────────────────────────

type Found =
  | { value: Copy; number: number; wanted: Wanted[] }
  | { problem: string };

interface Sealed {
  copies: SealedRow[];
  files: Omit<FileRow, "data">[];
  images: ImageRow[];
}

interface Next {
  hold: Hold;
  /** Hands a claimed delivery over. Hold no lock. */
  handOver: (
    at: At,
    claim: Row,
    copy: Copy,
    decided: Extract<Decision, { kind: "claim" }>,
  ) => Promise<boolean>;
}

export function createRelease(parts: PublisherParts, { hold, handOver }: Next) {
  const { ledger } = parts;

  /** Claims whatever may go now, and says what can't. */
  async function release(
    at: At,
    rows: Row[],
    step: Step,
    moment: Moment,
  ): Promise<At> {
    const { id } = at.post.header;
    const { global: written } = at.post.state;
    const state = inLineAgain(written, rows);
    const settings = at.publication.state.global;
    const sealed = {
      copies: await ledger.copiesOf(id, state.publishRound),
      files: await ledger.filesOf(id),
      images: await ledger.imagesOf(id),
    };
    const steps: PostAction[] = [];
    const claimed: Task[] = [];

    for (const delivery of state.deliveries) {
      const { channelId, status } = delivery;
      const row = rows.find(({ channel_id }) => channel_id === channelId);
      if (row?.state !== "ready" || !isPending(delivery)) continue;
      const isTaken = written.deliveries.some(
        (one) => one.channelId === channelId && one.status === "SENDING",
      );
      const place = {
        ...{ state, delivery, isTaken, row, settings },
        ...{ trouble: troubleOf(settings, channelId), isOn: moment.isOn },
        ...{ mediaBase: parts.mediaBase(), now: Date.now() },
      };
      let copy: Found;
      let next: Decision;
      try {
        copy = await copyFor(at, delivery, sealed, moment);
        if (!("problem" in copy) && copy.wanted.length > 0) {
          step.wanted.push(...copy.wanted);
          continue;
        }
        next =
          "problem" in copy
            ? fail(copy.problem)
            : decisionOn({ ...place, copy: copy.value });
      } catch (error) {
        // The other places don't wait for this one.
        logFailure(`Post ${id} can't be made ready for ${channelId}`, error);
        copy = { problem: NOT_READY };
        next = whenBroken(place);
      }
      if (next.kind === "wait") {
        const { reason: error } = next;
        if (error && delivery.error !== error) {
          // Nothing has happened to it, so it is due since the same time.
          const { at: since } = delivery;
          steps.push(record(channelId, row, { status, error, at: since }));
        }
      } else if (next.kind === "fail") {
        const { reason } = next;
        const where = whereToLook(settings, row);
        steps.push(
          record(
            channelId,
            row,
            row.unsure
              ? { status: "UNCLEAR", error: `${reason} ${where}` }
              : { status: "FAILED", error: reason },
          ),
        );
      } else if (next.kind === "ask") {
        steps.push(record(channelId, row, { status: "NEEDS_ACTION" }));
      } else if (!("problem" in copy)) {
        const claim = await ledger.change(row, {
          ...{ state: "claimed", token: crypto.randomUUID(), noted: false },
          ...{ claimed_at: iso(), copy_number: copy.number },
          // For after a crash.
          not_before: iso(next.due),
        });
        if (!claim) continue;
        claimed.push({
          deliveryId: claim.delivery_id,
          run: () => handOver(at, claim, copy.value, next),
        });
        if (!isTaken) {
          const sends = claim.sends + 1;
          steps.push(record(channelId, { sends }, { status: "SENDING" }));
        }
      }
    }
    const next = await changed(at, steps);
    // Only now that the post says so.
    step.tasks.push(...claimed);
    return next;
  }

  /** The sealed copy of what the place is to get now, whole. */
  async function copyFor(
    at: At,
    delivery: Delivery,
    { copies, files, images }: Sealed,
    { since }: Moment,
  ): Promise<Found> {
    const { id } = at.post.header;
    const state = at.post.state.global;
    const settings = at.publication.state.global;
    const { channelId } = delivery;
    const last = copies.find(({ channel_id }) => channel_id === channelId);
    const hash = destinationFingerprint(state, channelId);
    let copy: Copy;
    let isNew = false;
    const isChanged = delivery.contributors.length > 0;
    if (last && (last.content_hash === hash || !isChanged)) {
      // Without a change that people reviewed, the post can say what it wants.
      copy = JSON.parse(last.copy) as Copy;
    } else {
      if (!isChanged) {
        return {
          problem: modulesOf(settings)(channelId)
            ? LOST_COPY
            : troubleOf(settings, channelId)!,
        };
      }
      const rules = rulesOf(settings);
      const history = await parts.checkHistory(id, at.publication.header.id);
      if (!history.ok) {
        await hold(at.post, history.reason, true);
        return { problem: history.reason };
      }
      const { approved } = destinationApprovalState(state, delivery, rules);
      if (!delivery.approved || !approved) return { problem: NOT_APPROVED_NOW };
      if (!modulesOf(settings)(channelId)) {
        return { problem: troubleOf(settings, channelId)! };
      }
      const approvedAt = delivery.reviews.at(-1)?.at ?? delivery.at;
      copy = copyOf(state, settings, channelId, approvedAt);
      isNew = true;
    }
    if (copy.images.some(({ name }) => name === null)) {
      const own = withImagesOf(copy, images);
      if (own.problems.length > 0) {
        const problem = `${own.problems.join(" ")} ${NOTHING_POSTED} ${ANOTHER_TEXT}`;
        return { problem };
      }
      copy = own.copy;
    }
    const filled = withFiles(copy, files, since);
    if (filled.problems.length > 0) {
      const problem = `${filled.problems.join(" ")} ${NOTHING_POSTED}`;
      return { problem };
    }
    let number = last?.number ?? 0;
    if (filled.needs.length === 0 && (isNew || !isComplete(copy))) {
      number += 1;
      const seal = { round: state.publishRound, number };
      await ledger.seal([sealedRow(state, id, channelId, seal, filled.copy)]);
    }
    return {
      ...{ value: filled.copy, number },
      wanted: filled.needs,
    };
  }

  /** The next time at which something can change by itself. */
  async function nextTime(at: At, { isOn }: Moment): Promise<number | null> {
    const state = at.post.state.global;
    if (state.status !== "PUBLISHING") return null;
    const moduleOf = modulesOf(at.publication.state.global);
    const rows = await ledger.rowsOf(at.post.header.id);
    const now = Date.now();
    const times = state.deliveries.flatMap((delivery) => {
      const { channelId, status } = delivery;
      if (status === "SENDING") return [now + ASK_AGAIN];
      if (!isPending(delivery)) return [];
      const from = releaseTime(state, channelId, moduleOf);
      if (from === null) return [];
      const row = rows.find(({ channel_id }) => channel_id === channelId);
      const later = row?.not_before ? Date.parse(row.not_before) : 0;
      const soonest = isOn.ok ? now : now + ASK_AGAIN;
      return [Math.max(from, later, soonest)];
    });
    return times.length > 0 ? Math.min(...times) : null;
  }

  return { release, nextTime };
}
