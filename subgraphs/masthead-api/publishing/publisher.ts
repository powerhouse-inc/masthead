/**
 * Publishing: `look` does the next thing for one post, as often as it is asked.
 * What it does in which state, and why in that order, is in
 * `docs/publishing.md`. Nothing here waits for a network while it holds a lock.
 *
 * `start.ts` has what comes before a post goes out, `settle.ts` what is known of
 * its deliveries, `release.ts` what may go now, `hand-over.ts` the send itself,
 * and `words.ts` what people are told.
 */
import { within } from "../../../processors/post-index/patience.js";
import { publicationLock, settle } from "../access.js";
import type { Engine } from "../engine/engine.js";
import { logFailure } from "../errors.js";
import { withLock } from "../locks.js";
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
  type Hold,
  type IsOn,
  type Moment,
  type PublisherParts,
  type Step,
  type Task,
} from "./step.js";
import { ENGINE_SILENT, FOREIGN, OPEN } from "./words.js";

export type { PublisherParts } from "./step.js";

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
  const { handOver, ask, isStillGoing } = createHandOver(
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
    if (!named) return nothing(Date.now() + HELD_AGAIN);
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
          await hold(post, FOREIGN, true);
          return nothing(Date.now() + HELD_AGAIN);
        }
        const step = await task({ driveId, publication, post });
        // Before anybody else gets the lock. If it failed, nothing has begun.
        for (const { deliveryId } of step.tasks) flying.add(deliveryId);
        return step;
      }),
    );
  }

  /**
   * Does whatever is to do for the post now, and says when to look again. What
   * is sent goes on after this returns.
   */
  async function look(postId: string): Promise<number | null> {
    if (!isOn()) return null;
    // A failure to get a file counts for this look, and older ones don't.
    const since = iso();
    // Everything is had at the first turn, unless the post changes meanwhile.
    for (let turn = 0; turn < 5; turn++) {
      const engineIs = await engineState(engine);
      const step = await underLocks(postId, (at) => goOn(at, since, engineIs));
      for (const task of step.tasks) begin(postId, task);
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

  async function goOn(at: At, since: string, engineIs: IsOn): Promise<Step> {
    const isClosed =
      (await driveIsClosed(at.driveId)) && (await isIntact(at.publication));
    const { status } = at.post.state.global;
    // Its time was taken away, or it is over: then nothing holds it back.
    if (!isDue(at.post)) await ledger.letGo(at.post.header.id);
    else if (!isClosed) await hold(at.post, OPEN, true);
    if (status !== "PUBLISHING" && isClosed) {
      const started = await startIfDue(at);
      if ("next" in started) return started;
      at = started;
    }
    return deliver(at, { since, isOn: engineIs, isClosed });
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

  return {
    look,
    isStillGoing,
    /** Resolves once nothing is on its way any more, for tests and the end. */
    async idle(): Promise<void> {
      while (running.size > 0) await Promise.all(running);
    },
    ledger,
    engine,
  };
}
