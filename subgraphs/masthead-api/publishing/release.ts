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
import { sayOnce } from "../../../processors/post-index/patience.js";
import { logFailure } from "../errors.js";
import {
  copyOf,
  ForeignImage,
  inputOf,
  isComplete,
  LinkLeft,
  sealedRow,
  takesLink,
  withFiles,
  withImagesOf,
  type Copy,
} from "./copies.js";
import { dueOf } from "./due.js";
import type { Wanted } from "./files.js";
import type { FileRow, ImageRow, Row, SealedRow } from "./ledger.js";
import { proofOf, standingOf } from "./proof.js";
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
  type Told,
} from "./step.js";
import {
  afterDoubt,
  ANOTHER_TEXT,
  FOREIGN_IMAGE,
  LOST_COPY,
  OTHER_COPY,
  NO_ANSWER_TEXT,
  NO_LINK_COMES,
  LINK_WAS_LATE,
  NOT_APPROVED_NOW,
  NOT_HANDED_OVER,
  NOT_PUBLIC,
  NOT_READY,
  NOTHING_POSTED,
  tooLate,
  TRIED_IN_VAIN,
  troubleOf,
  UNREAD,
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
  row: Pick<Row, "unsure" | "not_before" | "failures">;
  /** When it was to go, see `due.ts`. Null as long as nobody knows. */
  due: number | null;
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
  /** It goes out now, like this. It was to go when it was `due`. */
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
  const due = place.due ?? from!;
  const isLate = now - due > GRACE;
  if (place.isTaken && now - Date.parse(delivery.at) > NO_ANSWER) {
    if (isLate) return fail(tooLate(settings, due));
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
    if (error instanceof ForeignImage) return fail(FOREIGN_IMAGE);
    if (!(error instanceof LinkLeft)) throw error;
    return fail(NO_LINK_COMES);
  }
  if (kind === "handoff") return { kind: "ask" };
  const off = kind === "piece" && !place.isOn.ok ? place.isOn.reason : null;
  if (isLate) {
    return fail(tooLate(settings, due, whyLate(place, off, from!)));
  }
  if (off === null) return { kind: "claim", input, due };
  // It starts by itself, a little later than Masthead.
  return now - due > ENGINE_STARTS ? { kind: "wait", reason: off } : wait;
}

/** What has kept a place from going in time, if Masthead knows it. */
function whyLate(
  { due, row, delivery }: Place,
  off: string | null,
  from: number,
): string | undefined {
  if (off !== null) return `the workflow engine was off: ${off}`;
  if (due !== null && from - due > GRACE) return LINK_WAS_LATE;
  return row.failures > 0 && delivery.error
    ? `${TRIED_IN_VAIN} ${delivery.error}`
    : undefined;
}

/** The same if its copy can't be made ready, because something is broken. */
export function whenBroken(place: Omit<Place, "copy">): Decision {
  const { state, delivery, settings, now } = place;
  const from = releaseTime(state, delivery.channelId, modulesOf(settings));
  const waits = now - (place.due ?? now);
  if (from === null || now < from || waits <= ENGINE_STARTS) return wait;
  return waits > NO_ANSWER
    ? fail(`${NOTHING_POSTED} ${NOT_READY}`)
    : { kind: "wait", reason: NOT_READY };
}

/**
 * The same if nobody can say just now whether its changed text may go. That is
 * never a no, and only the time ends it.
 */
export function whenLater(
  place: Omit<Place, "copy">,
  reason: string,
): Decision {
  const { state, delivery, row, settings, now } = place;
  const from = releaseTime(state, delivery.channelId, modulesOf(settings));
  if (from === null || now < from) return wait;
  if (row.not_before !== null && row.not_before > iso(now)) return wait;
  const waits = now - (place.due ?? from);
  if (waits > GRACE) return fail(tooLate(settings, now - waits, UNREAD));
  return waits > ENGINE_STARTS ? { kind: "wait", reason } : wait;
}

const mainOf = ({ destinations, deliveries }: State): Delivery | undefined =>
  deliveries.find(({ channelId }) =>
    destinations.some(
      (one) => one.channelId === channelId && one.role === "MAIN",
    ),
  );

// ── what comes of it ──────────────────────────────────────────────────────

type Found =
  | { value: Copy; number: number; wanted: Wanted[]; row: Row }
  | { problem: string }
  /** Nobody can say just now, and why. */
  | { later: string }
  /** That is asked for now, and the next look knows it. */
  | "unasked";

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
        due: dueOf(state, channelId, rows, modulesOf(settings)),
        ...{ trouble: troubleOf(settings, channelId), isOn: moment.isOn },
        ...{ mediaBase: parts.mediaBase(), now: Date.now() },
      };
      let copy: Found;
      let next: Decision;
      try {
        copy = await copyFor(at, delivery, row, sealed, moment);
        if (copy === "unasked") {
          step.isLater = true;
          continue;
        }
        if ("value" in copy && copy.wanted.length > 0) {
          step.wanted.push(...copy.wanted);
          continue;
        }
        if ("later" in copy) {
          step.isLater = true;
          next = whenLater(place, copy.later);
        } else {
          next =
            "problem" in copy
              ? fail(copy.problem)
              : decisionOn({ ...place, copy: copy.value });
        }
      } catch (error) {
        // The other places don't wait for this one.
        logFailure(`Post ${id} can't be made ready for ${channelId}`, error);
        copy = { problem: NOT_READY };
        next = whenBroken(place);
      }
      if (next.kind === "wait") {
        const { reason: error } = next;
        const proof = standingOf(row);
        if (error && delivery.error !== error && proof) {
          // Nothing has happened to it, unless the post still says that it is on
          // its way: no two states of a place have the same time.
          const at = isTaken ? undefined : delivery.at;
          const waits = status === "WAITING" ? status : "QUEUED";
          steps.push(
            record(channelId, row, { status: waits, proof, error, at }),
          );
        }
      } else if (next.kind === "fail") {
        const { reason } = next;
        const where = whereToLook(settings, row);
        const proof = proofOf(row);
        const told: Told = proof
          ? { status: "FAILED", proof, error: reason }
          : { status: "UNCLEAR", error: `${afterDoubt(reason)} ${where}` };
        steps.push(record(channelId, row, told));
      } else if (next.kind === "ask") {
        steps.push(record(channelId, row, { status: "NEEDS_ACTION" }));
      } else if ("value" in copy) {
        const claim = await ledger.change(copy.row, {
          ...{ state: "claimed", token: crypto.randomUUID(), noted: false },
          ...{ claimed_at: iso(), copy_number: copy.number },
          due_at: iso(next.due),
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

  /**
   * The sealed copy of what the place is to get now, whole. Only the one that its
   * row names counts, and only with the hash that belongs to it: a try to seal
   * that was given up on can come through at any time.
   */
  async function copyFor(
    at: At,
    delivery: Delivery,
    row: Row,
    { copies, files, images }: Sealed,
    { since, historyOf }: Moment,
  ): Promise<Found> {
    const { id } = at.post.header;
    const state = at.post.state.global;
    const settings = at.publication.state.global;
    const { channelId } = delivery;
    const last = copies.find(({ id }) => id === row.copy_id);
    const isChanged = delivery.contributors.length > 0;
    // Without a change that people reviewed, the post can say what it wants.
    const hash = isChanged
      ? destinationFingerprint(state, channelId)
      : row.content_hash;
    let copy: Copy;
    let isNew = false;
    if (last && last.content_hash === hash) {
      copy = JSON.parse(last.copy) as Copy;
    } else {
      if (!isChanged) {
        const why = last ? OTHER_COPY : LOST_COPY;
        return { problem: troubleOf(settings, channelId) ?? why };
      }
      const rules = rulesOf(settings);
      const history = historyOf(at);
      if (!history) return "unasked";
      if ("later" in history) {
        const { later } = history;
        sayOnce("A post's history couldn't be read", `${id}: ${later}`);
        return { later };
      }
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
    let mine = row;
    if (filled.needs.length === 0 && (isNew || !isComplete(copy))) {
      const numbers = copies
        .filter(({ channel_id }) => channel_id === channelId)
        .map((one) => one.number);
      number = Math.max(0, ...numbers) + 1;
      const seal = { round: state.publishRound, number };
      const sealed = {
        ...sealedRow(state, id, channelId, seal, filled.copy),
        content_hash: hash!,
      };
      await ledger.seal([sealed]);
      const named = { copy_id: sealed.id, content_hash: sealed.content_hash };
      const changedRow = await ledger.change(row, named);
      if (!changedRow) throw new Error("Somebody else has changed the row");
      mine = changedRow;
    }
    return {
      ...{ value: filled.copy, number, row: mine },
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
