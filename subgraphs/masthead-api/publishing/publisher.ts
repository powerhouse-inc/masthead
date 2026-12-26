/**
 * Publishing: `look` does the next thing for one post, as often as it is asked.
 * What it does in which state, and why in that order, is in
 * `docs/publishing.md`. Nothing here waits for a network while it holds a lock.
 */
import type { ActionOf, GlobalStateOf } from "document-model";
import {
  approvalState,
  approvedTooLateAt,
  destinationApprovalState,
} from "../../../document-models/post/approval.js";
import {
  destinationFingerprint,
  fingerprint,
} from "../../../document-models/post/fingerprint.js";
import { Post } from "../../../document-models/post/index.js";
import type { Publication } from "../../../document-models/publication/index.js";
import { pointsToMain } from "../../../document-models/shared/checks.js";
import { moduleById } from "../../../integrations/registry.js";
import { blocking, problems, type ProblemCode } from "../../../lib/compose.js";
import {
  firstDeliveries,
  GRACE,
  isWithdrawn,
  releasable,
  releaseTime,
  waitsForLink,
} from "../../../lib/deliveries.js";
import { channelsOf, modulesOf, rulesOf } from "../../../lib/publication.js";
import { publicationLock } from "../access.js";
import { noteReconnect } from "../engine/connections.js";
import type { Engine } from "../engine/engine.js";
import { AskLater } from "../engine/runtime.js";
import { logFailure } from "../errors.js";
import { withLock } from "../locks.js";
import type { checkHistory } from "../permissions/audit.js";
import { madeFor } from "../permissions/create.js";
import { driveIsClosed } from "../permissions/drive.js";
import {
  findPublication,
  isIntact,
  isPostOf,
  type DriveId,
  type PublicationDocument,
} from "../permissions/find.js";
import { switchboard } from "../permissions/switchboard.js";
import { postLock, type PostDocument } from "../post-access.js";
import { write } from "../writes.js";
import type { BlogPlace } from "./blog.js";
import {
  copyOf,
  inputOf,
  isComplete,
  LinkLeft,
  takesLink,
  withFiles,
  type Copy,
} from "./copies.js";
import type { Wanted } from "./files.js";
import type { FileRow, Ledger, NewRow, Row, SealedRow } from "./ledger.js";
import {
  isUnsure,
  meaningOf,
  shortened,
  type Known,
  type Meaning,
} from "./results.js";

const { actions } = Post;
type PostAction = ActionOf<typeof Post>;
type State = GlobalStateOf<typeof Post>;
type Delivery = State["deliveries"][number];
type PublicationState = GlobalStateOf<typeof Publication>;

export interface PublisherParts {
  ledger: Ledger;
  engine: Pick<
    Engine,
    "available" | "accountOf" | "check" | "send" | "outcome"
  >;
  blog: () => BlogPlace;
  /** Tells one connection of a channel from the next, if it has any. */
  connectionOf: (channelId: string) => Promise<string | undefined>;
  /** Where files are served, without a slash at the end. */
  mediaBase: () => string;
  /** Gets a file, or a row that says why it can't be had. Never throws. */
  getFile: (wanted: Wanted, postId: string) => Promise<FileRow>;
  checkHistory: typeof checkHistory;
  /** Another post of the publication that has the address on the blog. */
  addressTakenBy: (
    publicationId: string,
    slug: string,
    postId: string,
  ) => Promise<string | undefined>;
  /**
   * Finishes a swap of times that a crash has cut in half, or says why nobody
   * can. Undefined if there is none. Hold the publication's lock.
   */
  settleSwap: (
    postId: string,
    publication: PublicationDocument,
  ) => Promise<
    { isDone: true } | { isDone: false; reason: string } | undefined
  >;
  sleep: (ms: number) => Promise<void>;
}

/** The post and its publication, as they are while both locks are held. */
interface At {
  driveId: DriveId;
  publication: PublicationDocument;
  post: PostDocument;
}

/** What goes on with a delivery outside the locks. */
interface Task {
  deliveryId: string;
  /** Whether it has brought something that the post doesn't say yet. */
  run: () => Promise<boolean>;
}

interface Step {
  /** To begin once the locks are free. */
  tasks: Task[];
  /** Files to get before the next look. */
  wanted: Wanted[];
  /** When to look again, in the time of `Date`, or null for not by itself. */
  next: number | null;
}

const nothing = (next: number | null = null): Step => ({
  ...{ tasks: [], wanted: [] },
  next,
});

const SECOND = 1000;
const HOUR = 3600 * SECOND;
/** How soon the engine is asked again about a post that is on its way. */
const ASK_AGAIN = 15 * SECOND;
/** How soon a post is looked at again that is held back for now. */
const HELD_AGAIN = 60 * SECOND;
/** So long, nobody needs to know that it isn't there. */
const ENGINE_STARTS = 120 * SECOND;
/** After that, nobody expects an answer any more. */
const NO_ANSWER = HOUR;

const iso = (time = Date.now()) => new Date(time).toISOString();

// ── what people are told ──────────────────────────────────────────────────

const FOREIGN =
  "This post isn't in its publication any more as Masthead has made it, so it isn't published. Copy its text into a new post.";
const OPEN =
  "Others than Masthead can change this publication at the moment, so nothing is published. Open its drive in Masthead: it says why, and what to do. The post then goes out by itself, up to two hours late.";
const LOST_NOTES =
  "Masthead has lost its notes about this post, for example because an old backup was restored. It may have gone out. Look there before you send it again.";
const LOST_COPY =
  "Masthead has lost its sealed copy of this text, so it sends nothing. Leave this place out, and copy the text into a new post.";
const NO_ANSWER_TEXT =
  "For an hour, the workflow engine hasn't been able to say what became of this post. Look at the channel before you send it again.";
const LONG_ON_ITS_WAY =
  "This has been on its way for more than an hour. Other posts to this channel may be ahead of it. If it stays like this, ask whoever runs the Switchboard to look at its log and restart it: Masthead then finds out what became of the post.";
const NOTHING_POSTED = "Nothing was posted.";
const NO_LINK_COMES =
  "The main post has no link that could be put in place of {link}. Leave this place out.";
const NOT_PUBLIC =
  "This Switchboard has no public https address, so nobody can load the images. Whoever runs it has to set PUBLIC_URL.";
const NOT_APPROVED_NOW =
  "The change to this place isn't approved any more by today's rules and members. Change it again, and have it reviewed.";

/** The troubles of a channel, which stop no other place. */
const OF_THE_CHANNEL = new Set<ProblemCode>([
  "channel-gone",
  "channel-off",
  "channel-disconnected",
]);

/** Why the channel can't be used right now. */
function troubleOf(
  { channels }: PublicationState,
  channelId: string,
): string | undefined {
  const channel = channels.find(({ id }) => id === channelId);
  if (!channel || !moduleById(channel.moduleId)) {
    return "This channel doesn't exist any more. Leave this place out.";
  }
  const what = `${channel.name} is`;
  if (!channel.enabled) {
    return `${what} switched off. ${NOTHING_POSTED} Switch it on in the settings and send it again, or leave it out.`;
  }
  if (channel.connectionState !== "CONNECTED") {
    return `${what} not connected. ${NOTHING_POSTED} Connect it in the settings and send it again, or leave it out.`;
  }
  return undefined;
}

const nameOf = ({ channels }: PublicationState, channelId: string) =>
  channels.find(({ id }) => id === channelId)?.name ?? "The channel";

/** When the last try was, and as whom, for somebody who looks for it. */
function whereToLook({ timezone }: PublicationState, row: Row): string {
  const time = new Date(row.handed_at ?? row.claimed_at ?? row.known_at ?? 0);
  if (time.getTime() === 0) return "";
  const when = time.toLocaleString("en-GB", {
    ...{ day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" },
    timeZone: timezone ?? "UTC",
  });
  return `It was tried on ${when}${row.account ? `, as ${row.account}` : ""}.`;
}

const isFinal = ({ status }: Pick<Delivery, "status">) =>
  status === "SENT" || status === "SKIPPED";
const isPending = ({ status }: Pick<Delivery, "status">) =>
  status === "QUEUED" || status === "WAITING";

// ── reading and writing ───────────────────────────────────────────────────

async function readPost(postId: string): Promise<PostDocument | undefined> {
  const [found] = await switchboard().client.read.getMany([postId]);
  return Post.utils.isDocumentOfType(found) && found.header.id === postId
    ? found
    : undefined;
}

/** Writes into the post, and gives it as it is then. */
async function changed(at: At, steps: PostAction[]): Promise<At> {
  if (steps.length === 0) return at;
  const { client: clients } = switchboard();
  await write({ clients }, Post, at.post, steps);
  const post = await readPost(at.post.header.id);
  if (!post) throw new Error("The post is gone");
  return { ...at, post };
}

const record = (
  channelId: string,
  { sends }: Pick<Row, "sends">,
  {
    status,
    url,
    error,
  }: Pick<Meaning, "url" | "error"> & {
    status: Delivery["status"];
  },
) =>
  actions.recordDelivery({
    ...{ channelId, status, attempts: sends, at: iso() },
    url: url ?? null,
    // It can hold what a platform has answered.
    error: error == null ? null : shortened(error),
  });

/** Whether teasers or copies wait for this place's link. */
export const isAwaited = (
  { destinations, deliveries }: State,
  publication: PublicationState,
  channelId: string,
): boolean =>
  destinations.some(
    (one) => one.channelId === channelId && one.role === "MAIN",
  ) &&
  destinations.some(
    (one) =>
      waitsForLink(one, modulesOf(publication)) &&
      deliveries.some(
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

const resultIn = ({ result }: Row) =>
  result === null ? undefined : (JSON.parse(result) as Known);

export type Publisher = ReturnType<typeof createPublisher>;

export function createPublisher(parts: PublisherParts) {
  const { ledger, engine } = parts;
  /** The deliveries that this process is busy with, outside the locks. */
  const flying = new Set<string>();
  const running = new Set<Promise<void>>();
  const isFlying = ({ delivery_id }: Row) => flying.has(delivery_id);

  // ── one look ────────────────────────────────────────────────────────────

  /** Runs the task while nobody else changes the post or its publication. */
  async function underLocks(
    postId: string,
    task: (at: At) => Promise<Step>,
  ): Promise<Step> {
    const named = await readPost(postId);
    const driveId = named && (madeFor(named) as DriveId | undefined);
    // Never set up, or deleted.
    if (!driveId) return nothing();
    return withLock(publicationLock(driveId), () =>
      withLock(postLock(postId), async () => {
        const post = await readPost(postId);
        if (!post) return nothing();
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

  const hold = async (post: PostDocument, reason: string, passes: boolean) => {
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

  /**
   * Does whatever is to do for the post now, and says when to look again. What
   * is sent goes on after this returns.
   */
  async function look(postId: string): Promise<number | null> {
    // A failure to get a file counts for this look, and older ones don't.
    const since = iso();
    // Everything is had at the first turn, unless the post changes meanwhile.
    for (let turn = 0; turn < 5; turn++) {
      const isOn = await engine.available();
      const step = await underLocks(postId, (at) => goOn(at, since, isOn));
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

  async function goOn(at: At, since: string, isOn: IsOn): Promise<Step> {
    const isClosed =
      (await driveIsClosed(at.driveId)) && (await isIntact(at.publication));
    if (!isClosed) await hold(at.post, OPEN, true);
    const { status } = at.post.state.global;
    if (status !== "PUBLISHING" && isClosed) {
      const started = await startIfDue(at);
      if ("next" in started) return started;
      at = started;
    }
    return deliver(at, { since, isOn, isClosed });
  }

  // ── before it starts ────────────────────────────────────────────────────

  /** Starts the publishing if it is time and everything holds. */
  async function startIfDue(at: At): Promise<At | Step> {
    const { post, publication } = at;
    const { id } = post.header;
    const state = post.state.global;
    const { schedule } = state;
    if (["PUBLISHED", "ARCHIVED"].includes(state.status)) return at;
    if (!schedule) {
      // Left over from a crash, or somebody took its time away.
      await ledger.letGo(id);
      return at;
    }
    const slotAt = Date.parse(schedule.slotAt);
    if (Date.now() < slotAt) return nothing(slotAt);
    const held = await ledger.held(id);
    if (held && !held.passes && held.slot_at === schedule.slotAt) {
      return nothing();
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

    const history = await parts.checkHistory(id, publication.header.id);
    if (!history.ok) {
      await hold(post, history.reason, false);
      return nothing();
    }

    const reason =
      reasonAgainst(state, rules) ?? (await problemsOf(state, publication, id));
    if (reason) {
      // Its time has passed with it, so it is missed, too.
      const back = actions.returnToReview({
        ...{ reason: shortened(reason), at: iso() },
      });
      return missed("NOT_APPROVED", back);
    }
    return start(at);
  }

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
    const needsAddress = state.destinations.some(
      ({ role, channelId }) => role === "MAIN" || channelId === "blog",
    );
    if (!needsAddress) return undefined;
    if (!state.slug) {
      return "The post has no address yet. Give it one, such as our-first-day.";
    }
    const { id } = publication.header;
    if (await parts.addressTakenBy(id, state.slug, postId)) {
      return "Another post has this address already. Choose another one.";
    }
    return undefined;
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
    const sealed = state.destinations
      .filter(({ channelId }) => moduleOf(channelId))
      .map(({ channelId }): SealedRow => {
        const copy = copyOf(state, settings, channelId, state.approvedAt!);
        return newCopy(state, id, channelId, { round, number: 1 }, copy);
      });
    await ledger.seal(sealed);
    const rules = rulesOf(settings);
    const started = await changed(at, [
      actions.startPublishing({
        deliveries: places.map(({ channelId, status }) => {
          const error = troubleOf(settings, channelId);
          return error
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

  const newCopy = (
    state: State,
    postId: string,
    channelId: string,
    { round, number }: Pick<SealedRow, "round" | "number">,
    copy: Copy,
  ): SealedRow => ({
    ...{ post_id: postId, channel_id: channelId, round, number },
    content_hash: destinationFingerprint(state, channelId),
    sealed_at: iso(),
    copy: JSON.stringify(copy),
  });

  // ── once it has started ─────────────────────────────────────────────────

  type IsOn = Awaited<ReturnType<Engine["available"]>>;
  interface Moment {
    since: string;
    isOn: IsOn;
    isClosed: boolean;
  }

  async function deliver(at: At, moment: Moment): Promise<Step> {
    const { id } = at.post.header;
    const step = nothing();
    let rows = await ledger.rowsOf(id);
    at = await offBlog(at, rows);
    if (at.post.state.global.status === "PUBLISHING") {
      rows = await rowsFor(at, rows);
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
    if (!moment.isClosed) {
      const again = Date.now() + HELD_AGAIN;
      step.next = Math.max(step.next ?? again, again);
    }
    return step;
  }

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
    const isThere = deliveries.some(
      ({ channelId, status }) => channelId === "blog" && status === "SENT",
    );
    if (offBlogAt || !isThere || !row.off_by) return at;
    const by = { id: row.off_by };
    return changed(at, [actions.takeOffBlog({ by, at: iso() })]);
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
            await noteReconnect(at.publication, channelId);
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
      if (isPending(delivery) && pointsToMain(role) && isOff) {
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

  /** Claims whatever may go now, and says what can't. */
  async function release(
    at: At,
    rows: Row[],
    step: Step,
    moment: Moment,
  ): Promise<At> {
    const { id } = at.post.header;
    const state = at.post.state.global;
    const settings = at.publication.state.global;
    const moduleOf = modulesOf(settings);
    const { round, copies, files } = {
      round: state.publishRound,
      copies: await ledger.copiesOf(id, state.publishRound),
      files: await ledger.filesOf(id),
    };
    const due = releasable(state, moduleOf, new Date());
    const main = state.deliveries.find(({ channelId }) =>
      state.destinations.some(
        (one) => one.channelId === channelId && one.role === "MAIN",
      ),
    );
    const steps: PostAction[] = [];
    const claimed: Task[] = [];

    for (const delivery of state.deliveries) {
      const { channelId, status } = delivery;
      const row = rows.find(({ channel_id }) => channel_id === channelId);
      const isOpen = isPending(delivery) || status === "SENDING";
      if (!row || row.state !== "ready" || !isOpen) continue;
      const fail = (reason: string) => {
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
      };
      const copy = await copyFor(at, delivery, {
        copies,
        files,
        round,
        moment,
      });
      if ("problem" in copy) {
        fail(copy.problem);
        continue;
      }
      if (copy.wanted.length > 0) {
        step.wanted.push(...copy.wanted);
        continue;
      }
      if (status !== "SENDING" && !due.includes(channelId)) {
        const isStranded = main?.status === "SKIPPED" && status === "QUEUED";
        const from = releaseTime(state, channelId, moduleOf);
        if (isStranded && from === null) fail(NO_LINK_COMES);
        continue;
      }
      if (row.not_before !== null && row.not_before > iso()) continue;
      const isLost =
        status === "SENDING" &&
        row.unsure &&
        Date.now() - Date.parse(delivery.at) > NO_ANSWER;
      if (isLost) {
        fail(NO_ANSWER_TEXT);
        continue;
      }
      const trouble = troubleOf(settings, channelId);
      if (trouble) {
        fail(trouble);
        continue;
      }
      const link =
        main?.status === "SENT" ? (main.url ?? undefined) : undefined;
      const { value } = copy;
      const { role } = value;
      if (pointsToMain(role) && takesLink(value) && link === undefined) {
        // A copy that names no main address, and has a {link} all the same.
        if (main && !isFinal(main)) continue;
        fail(NO_LINK_COMES);
        continue;
      }
      const base = parts.mediaBase();
      const hasFiles = value.media.length + value.images.length > 0;
      const kind = moduleById(value.moduleId)?.delivery.kind;
      if (hasFiles && kind === "piece" && !base.startsWith("https://")) {
        fail(`${NOT_PUBLIC} ${NOTHING_POSTED}`);
        continue;
      }
      let input: ReturnType<typeof inputOf>;
      try {
        input = inputOf(value, pointsToMain(role) ? link : undefined, base);
      } catch (error) {
        if (!(error instanceof LinkLeft)) throw error;
        fail(NO_LINK_COMES);
        continue;
      }
      if (kind === "handoff") {
        steps.push(record(channelId, row, { status: "NEEDS_ACTION" }));
        continue;
      }
      if (kind === "piece" && !moment.isOn.ok) {
        const { reason } = moment.isOn;
        const from =
          releaseTime(state, channelId, moduleOf) ?? Date.parse(delivery.at);
        const waits = Date.now() - from;
        if (waits > GRACE) fail(`${NOTHING_POSTED} ${reason}`);
        // It starts by itself, a little later than Masthead.
        else if (
          waits > ENGINE_STARTS &&
          delivery.error !== reason &&
          isPending(delivery)
        ) {
          steps.push(record(channelId, row, { status, error: reason }));
        }
        continue;
      }
      const claim = await ledger.change(row, {
        ...{ state: "claimed", token: crypto.randomUUID(), noted: false },
        ...{ claimed_at: iso(), copy_number: copy.number },
      });
      if (!claim) continue;
      claimed.push({
        deliveryId: claim.delivery_id,
        run: () => handOver(at, claim, value, input),
      });
      if (status !== "SENDING") {
        const sends = claim.sends + 1;
        steps.push(record(channelId, { sends }, { status: "SENDING" }));
      }
    }
    const next = await changed(at, steps);
    // Only now that the post says so.
    step.tasks.push(...claimed);
    return next;
  }

  type Found =
    | { value: Copy; number: number; wanted: Wanted[] }
    | { problem: string };

  /** The sealed copy of what the place is to get now, whole. */
  async function copyFor(
    at: At,
    delivery: Delivery,
    {
      copies,
      files,
      round,
      moment: { since },
    }: {
      copies: SealedRow[];
      files: Omit<FileRow, "data">[];
      round: number;
      moment: Moment;
    },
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
    const filled = withFiles(copy, files, since);
    if (filled.problems.length > 0) {
      const problem = `${filled.problems.join(" ")} ${NOTHING_POSTED}`;
      return { problem };
    }
    let number = last?.number ?? 0;
    if (filled.needs.length === 0 && (isNew || !isComplete(copy))) {
      number += 1;
      const seal = { round, number };
      await ledger.seal([newCopy(state, id, channelId, seal, filled.copy)]);
    }
    return {
      ...{ value: filled.copy, number },
      wanted: filled.needs.map((source) => ({
        source,
        shown: copy.images.find((one) => one.source === source)?.shown ?? "",
        media: copy.media.find((one) => one.source === source),
      })),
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

  /** Writes a result down. It must not be lost, so this tries again. */
  async function know(row: Row, result: Known): Promise<boolean> {
    for (let turn = 0; ; turn++) {
      try {
        const known = await ledger.change(row, {
          ...{ state: "known", result: JSON.stringify(result) },
          known_at: iso(),
        });
        return known !== undefined;
      } catch (error) {
        // The engine still has it, and is asked then.
        if (turn === 3) throw error;
        await parts.sleep(SECOND * 3 ** turn);
      }
    }
  }

  /** Hands a claimed delivery over, once. True if its result is known then. */
  async function handOver(
    { driveId, post, publication }: At,
    claim: Row,
    copy: Copy,
    input: ReturnType<typeof inputOf>,
  ): Promise<boolean> {
    const { channel_id: channelId, delivery_id: deliveryId, unsure } = claim;
    const isBlog = moduleById(copy.moduleId)?.delivery.kind === "blog";
    // Somebody may have switched it off since.
    const now = await findPublication(driveId);
    const trouble = now
      ? troubleOf(now.state.global, channelId)
      : `The publication can't be found. ${NOTHING_POSTED}`;
    if (trouble) return know(claim, { kind: "stopped", reason: trouble });
    // The blog knows what it has, and asking it twice changes nothing.
    if (unsure && !isBlog) {
      const before = await askFor(claim, claim.claimed_at);
      if (before?.kind === "sent") return know(claim, before);
      if (before === undefined) return false;
      const other = await otherAccount(claim);
      if (other) return know(claim, { kind: "stopped", reason: other });
    }
    const handed = await ledger.change(claim, {
      ...{ state: "handed", handed_at: iso(), sends: claim.sends + 1 },
      account: isBlog ? null : ((await engine.accountOf(channelId)) ?? null),
      connection: (await parts.connectionOf(channelId)) ?? null,
    });
    // Somebody else has it: another process, or it is settled.
    if (!handed) return false;
    const result = isBlog
      ? await parts.blog().publish({
          ...{ postId: post.header.id, copy },
          publicationId: publication.header.id,
          since: new Date(handed.handed_at!),
        })
      : await engine.send(channelId, deliveryId, {
          ...input,
          ...(unsure && { repeat: true }),
        });
    return result.kind === "running" ? false : know(handed, result);
  }

  /**
   * What became of the last try. Undefined while it is on its way, or nobody
   * can say.
   */
  async function askFor(
    row: Row,
    since: string | null,
  ): Promise<Known | undefined> {
    try {
      const { channel_id, delivery_id } = row;
      const result = await engine.outcome(
        ...([channel_id, delivery_id] as const),
        new Date(since ?? 0),
      );
      return result.kind === "running" ? undefined : result;
    } catch (error) {
      if (error instanceof AskLater) return undefined;
      throw error;
    }
  }

  /** Asks about a delivery that was handed over, maybe by another process. */
  async function ask(row: Row): Promise<boolean> {
    const copies = await ledger.copiesOf(row.post_id, row.round);
    const sealed = copies.find(
      ({ channel_id, number }) =>
        channel_id === row.channel_id && number === row.copy_number,
    );
    const copy = sealed && (JSON.parse(sealed.copy) as Copy);
    let result: Known | undefined;
    if (copy && moduleById(copy.moduleId)?.delivery.kind === "blog") {
      const answer = await parts.blog().publish({
        ...{ postId: row.post_id, publicationId: row.publication_id, copy },
        since: new Date(row.handed_at ?? 0),
      });
      result = answer.kind === "running" ? undefined : answer;
    } else {
      result = await askFor(row, row.claimed_at);
    }
    if (result) return know(row, result);
    if (Date.now() - Date.parse(row.handed_at ?? "") < NO_ANSWER) return false;
    return know(row, { kind: "unclear", reason: NO_ANSWER_TEXT });
  }

  /** Why a repeat would go somewhere else than the try before, if it would. */
  async function otherAccount(row: Row): Promise<string | undefined> {
    const { channel_id: channelId, account: before } = row;
    const connection = (await parts.connectionOf(channelId)) ?? null;
    let account = await engine.accountOf(channelId);
    if (account === undefined && before !== null) {
      // A name can be old or missing until the connection is tried.
      await engine.check(channelId).catch(() => {});
      account = await engine.accountOf(channelId);
    }
    const isSame =
      before === null || account === undefined
        ? before === null && row.connection === connection
        : before === account;
    if (isSame) return undefined;
    return before === null || account === undefined
      ? "Masthead can't tell whether this channel still posts to the same account, so it doesn't send the post again. Mark it as posted, or leave this place out."
      : `The first try went to ${before}, and this channel posts to ${account} now. So Masthead doesn't send the post again. Mark it as posted, leave this place out, or connect the channel to ${before} again.`;
  }

  return {
    look,
    /** Resolves once nothing is on its way any more, for tests and the end. */
    async idle(): Promise<void> {
      while (running.size > 0) await Promise.all(running);
    },
    ledger,
    engine,
  };
}
