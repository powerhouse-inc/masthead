/**
 * Publishing: `look` does the next thing for one post, as often as it is asked.
 * What it does in which state, and why in that order, is in
 * `docs/publishing.md`. Nothing here waits for a network while it holds a lock.
 *
 * `start.ts` has what comes before a post goes out, `settle.ts` what is known of
 * its deliveries, `release.ts` what may go now, `hand-over.ts` the send itself,
 * and `words.ts` what people are told.
 */
import { TooLate, within } from "../../../processors/post-index/patience.js";
import { lookAgain } from "../../../processors/post-index/queries.js";
import { publicationLock, settle } from "../access.js";
import type { Engine } from "../engine/engine.js";
import { logFailure } from "../errors.js";
import { withLock } from "../locks.js";
import { UNREAD } from "../permissions/audit.js";
import { madeFor } from "../permissions/create.js";
import { driveIsClosed } from "../permissions/drive.js";
import {
  findPublication,
  isIntact,
  isPostOf,
  type DriveId,
} from "../permissions/find.js";
import { postLock, type PostDocument } from "../post-access.js";
import { createHandOver, type Begun } from "./hand-over.js";
import { createLine } from "./proof.js";
import { createRelease } from "./release.js";
import { createSettle, rowsFor } from "./settle.js";
import { createStart } from "./start.js";
import {
  ASK_AGAIN,
  HELD_AGAIN,
  iso,
  nothing,
  readPost,
  SECOND,
  type At,
  type Flight,
  type History,
  type Hold,
  type IsOn,
  type Moment,
  type PublisherParts,
  type Step,
  type Task,
} from "./step.js";
import { ENGINE_SILENT, FOREIGN, NO_PUBLICATION, OPEN } from "./words.js";

export type { PublisherParts } from "./step.js";

const CHECK_LIMIT = 5 * SECOND;

/**
 * After that, a check of a history counts as "not now", and is asked for again.
 * While somebody disturbs it, it can honestly take 75 seconds.
 */
const ANSWER_LIMIT = 120 * SECOND;

/** An engine that takes longer to say whether it runs counts as off. */
const ENGINE_LIMIT = 30 * SECOND;

/** Whether the engine runs. Always answers, or the blog would wait for it. */
export const engineState = (
  engine: Pick<Engine, "available">,
  limit = ENGINE_LIMIT,
): Promise<IsOn> =>
  within(engine.available(), limit).catch((error: unknown) => {
    logFailure("The workflow engine doesn't say whether it runs", error);
    return { ok: false, reason: ENGINE_SILENT };
  });

/** Whether anything of the post is to go out by now. */
function isDue({ state }: PostDocument): boolean {
  const { status, schedule } = state.global;
  if (status === "PUBLISHED" || status === "ARCHIVED") return false;
  return (
    status === "PUBLISHING" ||
    (schedule != null && Date.parse(schedule.slotAt) <= Date.now())
  );
}

export type Publisher = ReturnType<typeof createPublisher>;

export function createPublisher(
  parts: PublisherParts,
  /** Whether this process publishes. What waits for its turn then doesn't go. */
  isOn: () => boolean = () => true,
  /** How long a look waits for the check of a history. */
  patience = CHECK_LIMIT,
  /** How long the check itself may take. */
  limit = ANSWER_LIMIT,
) {
  const { ledger, engine } = parts;
  /** The deliveries that this process is busy with, outside the locks. */
  const flying = new Set<string>();
  const running = new Set<Promise<void>>();
  const begun = new Map<string, Begun>();
  const line = createLine();
  const asking = new Map<string, number>();
  const flight: Flight = {
    isFlying: ({ delivery_id }) => flying.has(delivery_id),
    begunAt: ({ token }) => begun.get(token ?? "")?.since,
    askedAt: ({ delivery_id }) => asking.get(delivery_id),
    inLine: line.proofFor,
  };
  const { isFlying } = flight;

  const hold: Hold = async (post, reason, passes) => {
    const { header, state } = post;
    const { publicationId, schedule } = state.global;
    const slot_at = schedule?.slotAt ?? null;
    const before = await ledger.held(header.id);
    if (
      before?.reason === reason &&
      before.passes === passes &&
      before.slot_at === slot_at
    ) {
      return;
    }
    logFailure(`Post ${header.id} is held back`, reason);
    await ledger.hold({
      ...{ post_id: header.id, publication_id: publicationId ?? "" },
      ...{ reason, passes, slot_at, since: iso() },
    });
  };

  const { startIfDue } = createStart(parts, hold);
  const { handOver, ask, askOnce, isStillGoing } = createHandOver(
    ...([parts, isOn, begun, line, asking] as const),
  );
  const { offBlog, settled } = createSettle(parts, flight, ask);
  const { release, nextTime } = createRelease(parts, { hold, handOver });

  // ── one look ────────────────────────────────────────────────────────────

  /** Runs the task while nobody else changes the post or its publication. */
  async function underLocks(
    postId: string,
    task: (at: At) => Promise<Step>,
  ): Promise<Step> {
    const named = await readPost(postId);
    const driveId = named && (madeFor(named) as DriveId | undefined);
    // Deleted, or the reactor doesn't find it for a moment.
    if (!named) {
      // The index tells the two apart, and people if this lasts.
      lookAgain(postId);
      return nothing(Date.now() + HELD_AGAIN);
    }
    // Never set up.
    if (!driveId) return nothing();
    // A change of the slots that broke off: before anything goes by a slot.
    await settle(driveId, true);
    return withLock(publicationLock(driveId), () =>
      withLock(postLock(postId), async () => {
        const post = await readPost(postId);
        if (!post) return nothing(Date.now() + HELD_AGAIN);
        const publication = await findPublication(driveId);
        if (!publication || !(await isPostOf(post, publication))) {
          // Not found is no answer, and the other one is.
          await hold(post, publication ? FOREIGN : NO_PUBLICATION, true);
          return nothing(Date.now() + HELD_AGAIN);
        }
        const step = await task({ driveId, publication, post });
        // Before anybody else gets the lock. If it failed, nothing has begun.
        for (const { deliveryId } of step.tasks) flying.add(deliveryId);
        return step;
      }),
    );
  }

  /** What a check of the history has said, and of which state of the post. */
  interface Checked {
    seen: string;
    history: History;
  }
  /** What took too long for the look that asked, for the next one. */
  const checked = new Map<string, Checked>();
  /** The posts whose history is being checked. */
  const checking = new Set<string>();

  /** Everything that the answer depends on. With another one, it is no answer. */
  const seenIn = ({ post, publication }: At) =>
    JSON.stringify([post, publication].map(({ header }) => header.revision));

  /**
   * Checks the history, without a lock. While somebody disturbs it that can take
   * more than a minute, and others have posts that are due. So a look waits for a
   * few seconds only, and the next one follows as soon as the answer is there.
   */
  async function check(at: At): Promise<Checked | undefined> {
    const { id } = at.post.header;
    if (checking.has(id)) return undefined;
    checking.add(id);
    const seen = seenIn(at);
    const answer = parts.checkHistory(id, at.publication.header.id);
    const task = within(answer, limit)
      .catch((error: unknown): History => {
        if (!(error instanceof TooLate)) throw error;
        logFailure(`The check of post ${id} doesn't end`, error);
        return { ok: false, later: UNREAD };
      })
      .then((history) => ({ seen, history }))
      .finally(() => checking.delete(id));
    try {
      return await within(task, patience);
    } catch (error) {
      if (!(error instanceof TooLate)) throw error;
      const run = async () => {
        checked.set(id, await task);
        return true;
      };
      begin(id, { deliveryId: `history ${id}`, run });
      return undefined;
    }
  }

  /**
   * Does whatever is to do for the post now, and says when to look again. What
   * is sent goes on after this returns.
   */
  async function look(postId: string): Promise<number | null> {
    if (!isOn()) return null;
    // A failure to get a file counts for this look, and older ones don't.
    const since = iso();
    // One answer for each look. The next one asks anew.
    let known = checked.get(postId);
    checked.delete(postId);
    // Everything is had at the first turn, unless the post changes meanwhile.
    for (let turn = 0; turn < 5; turn++) {
      const engineIs = await engineState(engine);
      const unasked: At[] = [];
      const historyOf = (at: At) => {
        // That nobody could read it says nothing of any state, and never lets
        // anything out. So it counts, whatever has changed meanwhile.
        if (known && ("later" in known.history || known.seen === seenIn(at))) {
          return known.history;
        }
        unasked.push(at);
        return undefined;
      };
      const step = await underLocks(postId, (at) =>
        goOn(at, { since, isOn: engineIs, historyOf }),
      );
      for (const task of step.tasks) begin(postId, task);
      const asks = unasked.at(-1);
      if (asks) {
        known = await check(asks);
        if (known) continue;
      }
      if (step.wanted.length === 0) return step.next;
      for (let from = 0; from < step.wanted.length; from += 4) {
        const files = await Promise.all(
          step.wanted
            .slice(from, from + 4)
            .map((wanted) => parts.getFile(wanted, postId)),
        );
        for (const file of files) await ledger.addFile(file);
      }
    }
    return Date.now() + ASK_AGAIN;
  }

  async function goOn(at: At, moment: Omit<Moment, "isClosed">): Promise<Step> {
    const isClosed =
      (await driveIsClosed(at.driveId)) && (await isIntact(at.publication));
    const { status } = at.post.state.global;
    // Its time was taken away, or it is over: then nothing holds it back.
    if (!isDue(at.post)) await ledger.letGo(at.post.header.id);
    else if (!isClosed) await hold(at.post, OPEN, true);
    if (status !== "PUBLISHING" && isClosed) {
      const started = await startIfDue(at, moment.historyOf);
      if ("next" in started) return started;
      at = started;
    }
    return deliver(at, { ...moment, isClosed });
  }

  async function deliver(at: At, moment: Moment): Promise<Step> {
    const { id } = at.post.header;
    const step = nothing();
    let rows = await ledger.rowsOf(id);
    at = await offBlog(at, rows);
    if (at.post.state.global.status === "PUBLISHING") {
      rows = await rowsFor(ledger, at, rows);
      ({ at, rows } = await settled(at, rows, step));
    }
    if (at.post.state.global.status !== "PUBLISHING") {
      // Nothing is left to be written into it.
      for (const row of rows) {
        if (!row.noted && !isFlying(row)) {
          await ledger.change(row, { noted: true });
        }
      }
      if (!moment.isClosed) step.next = Date.now() + HELD_AGAIN;
      return step;
    }
    if (moment.isClosed) {
      await ledger.letGo(id);
      at = await release(at, rows, step, moment);
    }
    // Otherwise nothing new goes out until somebody has closed the drive.
    step.next = await nextTime(at, moment);
    if (step.isLater) {
      step.next = Math.max(step.next ?? 0, Date.now() + ASK_AGAIN);
    }
    if (!moment.isClosed) {
      const again = Date.now() + HELD_AGAIN;
      step.next = Math.max(step.next ?? again, again);
    }
    return step;
  }

  // ── outside the locks ───────────────────────────────────────────────────

  /** Begins a task, and looks at the post again if it has brought something. */
  function begin(postId: string, { deliveryId, run }: Task): void {
    const work = (async () => {
      let hasNews = false;
      try {
        hasNews = await run();
      } catch (error) {
        logFailure(`A delivery of post ${postId} is asked for later`, error);
      }
      // Before the look, which would leave it alone otherwise.
      flying.delete(deliveryId);
      if (!hasNews) return;
      try {
        await look(postId);
      } catch (error) {
        logFailure(`Post ${postId} is looked at again later`, error);
      }
    })();
    running.add(work);
    void work.then(() => running.delete(work));
  }

  /**
   * After a start, for a post with a place that nobody could be sure of: see
   * `askOnce`. False if that isn't known yet.
   */
  async function lookBack(postId: string): Promise<boolean> {
    const post = await readPost(postId);
    if (!post) return false;
    const { deliveries, publishRound } = post.state.global;
    const outcomes = new Set<string>();
    for (const row of await ledger.rowsOf(postId)) {
      const { channel_id, round, state, unsure, noted } = row;
      const place = deliveries.find(
        ({ channelId, status }) =>
          channelId === channel_id && status === "UNCLEAR",
      );
      const isDoubtful = state === "known" && unsure && noted;
      if (!place || !isDoubtful || round !== publishRound) continue;
      // The blog has no calls that go on by themselves.
      if (channel_id === "blog") continue;
      outcomes.add(await askOnce(row, place.at));
    }
    if (outcomes.has("news")) await look(postId);
    return !outcomes.has("later");
  }

  return {
    look,
    lookBack,
    isStillGoing,
    /** Resolves once nothing is on its way any more, for tests and the end. */
    async idle(): Promise<void> {
      while (running.size > 0) await Promise.all(running);
    },
    ledger,
    engine,
  };
}
