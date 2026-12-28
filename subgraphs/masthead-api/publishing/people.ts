/**
 * What people decide about a delivery. The Switchboard writes it into the post
 * with their name, and the publisher goes on from there at once.
 */
import type {
  BaseSubgraph,
  SchemaBuilder,
  SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph, type GlobalStateOf } from "document-model";
import { Post } from "../../../document-models/post/index.js";
import {
  DeliveryFinal,
  DeliveryNotApproved,
  DeliveryNotFound,
} from "../../../document-models/post/v1/errors.js";
import { pointsToMain } from "../../../document-models/shared/checks.js";
import { moduleById } from "../../../integrations/registry.js";
import {
  isWithdrawn,
  linkOverdue,
  releaseTime,
} from "../../../lib/deliveries.js";
import { modulesOf } from "../../../lib/publication.js";
import type { Action } from "../../../lib/roles.js";
import {
  missingSince,
  sharedIndex,
} from "../../../processors/post-index/queries.js";
import {
  lookTwice,
  requireDrive,
  requireMember,
  requireRole,
} from "../access.js";
import { forReaders } from "../blog/files.js";
import { addressOnBlog, tellSite } from "../blog/runtime.js";
import { mayBeOut as mayBeRead } from "../blog/shelf.js";
import { problem, refusal } from "../errors.js";
import {
  changed,
  POST_ID,
  requirePostToRead,
  withPosts,
  type Asking,
  type AtPost,
} from "../post-access.js";
import { POST_WORDS } from "../post-errors.js";
import {
  MastheadDeliveries,
  MastheadHeld,
  MastheadPostChange,
} from "../schema.js";
import { CALL, now } from "../shared.js";
import { rehearse, write } from "../writes.js";
import {
  ForeignImage,
  inputOf,
  isComplete,
  LinkLeft,
  type Copy,
} from "./copies.js";
import { dueOf } from "./due.js";
import type { Held, Ledger, Row } from "./ledger.js";
import { checkedLink } from "./links.js";
import {
  noted,
  proofOf,
  standingOf,
  type Guarded,
  type NeverOut,
} from "./proof.js";
import type { Known } from "./results.js";
import {
  isStillGoing,
  isTurnedOff,
  ledgerOf,
  mediaBaseOf,
  requireTurnedOn,
  wake,
} from "./runtime.js";
import {
  isAwaited,
  isBlogMain,
  isLeftOutWithMain,
  leftOutWithNote,
  noteOf,
  rowsFor,
} from "./settle.js";
import { isFinal, type LeftOut, type PostAction } from "./step.js";
import { BLOG_LEFT_OUT, LOST_FOR_NOW, STILL_WAITING } from "./words.js";

const { actions } = Post;
const BLOG = "blog";
type Delivery = GlobalStateOf<typeof Post>["deliveries"][number];

interface Deciding extends Asking {
  args: {
    postId: string;
    channelId: string;
    seenAt: string;
    seenStatus?: string | null;
    url?: string | null;
    hasOpened?: boolean | null;
  };
}

/** A delivery with all that is known of it, while both locks are held. */
interface AtDelivery {
  at: AtPost;
  delivery: Delivery;
  row: Row | undefined;
  /** All rows of this round. */
  rows: Row[];
  /** The channel's module, unless the channel is gone. */
  kind: "blog" | "handoff" | "piece" | undefined;
  isOut: boolean;
}

const inRound = (rows: Row[], channelId: string, round: number) =>
  rows.find((one) => one.channel_id === channelId && one.round === round);

const resultIn = (row: Row | undefined) =>
  row?.state === "known" && row.result !== null
    ? (JSON.parse(row.result) as Known)
    : undefined;

function deliveryIn({ post }: AtPost, channelId: string): Delivery {
  const found = post.state.global.deliveries.find(
    (one) => one.channelId === channelId,
  );
  if (found) return found;
  throw refusal(new DeliveryNotFound(), POST_WORDS);
}

const kindOf = ({ publication }: AtPost, channelId: string) =>
  modulesOf(publication.state.global)(channelId)?.delivery.kind;

const isSame = (one: string, other: string) =>
  Date.parse(one) === Date.parse(other);

const conflict = () =>
  problem(
    "CONFLICT",
    "Something has happened to this since you looked. Look at it again, and then decide.",
  );

/** What a person decides is about the delivery as they have seen it. */
function requireSeen(
  { seenAt, seenStatus }: Deciding["args"],
  delivery: Delivery,
): void {
  const isSameState = seenStatus == null || seenStatus === delivery.status;
  if (!isSameState || !isSame(seenAt, delivery.at)) throw conflict();
}

const onItsWay = () =>
  problem(
    "SENDING",
    "This is still on its way. Wait until it is clear what became of it.",
  );

/**
 * Runs the task for an editor, while nobody else changes the post. What the
 * person decides is about the delivery as they have seen it.
 */
async function decide(
  call: Deciding,
  task: (found: AtDelivery, ledger: Ledger) => Promise<void>,
  /** Whether it is done already, so that pressing twice changes nothing. */
  isDone: (delivery: Delivery) => boolean = () => false,
  /** Whether it can be decided while the post says that it is on its way. */
  isForAll = false,
) {
  const { postId, channelId } = call.args;
  const ledger = ledgerOf(call.subgraph);
  // Also after a refusal: then they are told what they haven't seen yet.
  try {
    return await withPosts(call, [postId], "publication", async ([at]) => {
      requireRole(at, "handleDelivery");
      const delivery = deliveryIn(at, channelId);
      const { contentRevision } = at.post.state.global;
      if (!isDone(delivery)) {
        // Before anything else: they may be about to end what they haven't seen.
        requireSeen(call.args, delivery);
        if (delivery.status === "SENT" || delivery.status === "SKIPPED") {
          throw refusal(new DeliveryFinal(), POST_WORDS);
        }
        if (delivery.status === "SENDING" && !isForAll) throw onItsWay();
        // The publisher makes them, and may not have got to that yet.
        const rows = await rowsFor(ledger, at, await ledger.rowsOf(postId));
        const row = rows.find((one) => one.channel_id === channelId);
        const isOut = resultIn(row)?.kind === "sent";
        const kind = kindOf(at, channelId);
        await task({ at, delivery, row, rows, kind, isOut }, ledger);
      }
      return changed(call, postId, contentRevision);
    });
  } finally {
    wake(postId);
  }
}

/** What a person makes of a delivery. As in `step.ts`, no doubt is left out. */
type Decided =
  | { status: "SENT"; url?: string | null }
  | { status: "QUEUED"; proof: NeverOut | Guarded }
  | ({ status: "SKIPPED" } & LeftOut);

const record = (
  { request }: Asking,
  { at, delivery }: Pick<AtDelivery, "at" | "delivery">,
  to: Decided,
  before: PostAction[] = [],
) => {
  const { channelId, attempts } = delivery;
  const { status } = to;
  const url = status === "SENT" ? to.url : undefined;
  const error = status === "SKIPPED" ? to.error : undefined;
  const who = { by: { id: at.actor.id }, at: now() };
  return write(request, Post, at.post, [
    ...before,
    actions.recordDelivery({ channelId, status, attempts, url, error, ...who }),
  ]);
};

/**
 * Notes that it is to go from now on. It comes before the post says so: a crash
 * in between leaves a place that nobody sends, and not one that is late already.
 *
 * Their word is as old as what was on their screen. Whatever has ended after
 * that, they can't have seen.
 */
async function wantNow(
  ledger: Ledger,
  row: Row | undefined,
  { at: seenAt }: Delivery,
): Promise<NeverOut | Guarded> {
  // The ledger knows something that the post hasn't told them yet.
  if (!row?.noted) throw conflict();
  const isReady = row.state === "ready";
  const changedRow = await ledger.change(row, {
    ...{ due_at: now(), word_at: seenAt },
    // What was left of the tries before is over with that.
    ...(isReady && { not_before: null, failures: 0 }),
  });
  const standing = changedRow && standingOf(changedRow);
  if (!standing) throw conflict();
  return standing;
}

// ── the decisions ─────────────────────────────────────────────────────────

/**
 * An earlier send of this post to the channel that can still arrive. Whoever
 * looks there before it has ended can't know yet, so their word wouldn't count.
 */
const isWaiting = async (row: Row | undefined, { status }: Delivery) =>
  status === "UNCLEAR" && row !== undefined && (await isStillGoing(row));

/** Asks before anything is locked. The publisher looks once more. */
async function requireOver(call: Deciding): Promise<void> {
  const { postId, channelId } = call.args;
  const at = await requirePostToRead(call, postId);
  requireRole(at, "handleDelivery");
  const rows = await ledgerOf(call.subgraph).rowsOf(postId);
  const row = rows.find((one) => one.channel_id === channelId);
  if (await isWaiting(row, deliveryIn(at, channelId))) {
    throw problem("STILL_WAITING", STILL_WAITING);
  }
}

const retry = async (call: Deciding) => {
  if (!isTurnedOff()) await requireOver(call);
  return decide(
    call,
    async (found, ledger) => {
      requireTurnedOn();
      const { at, delivery, isOut } = found;
      const state = at.post.state.global;
      if (isOut) {
        throw problem(
          "OUT_ALREADY",
          "This is out already, and only its link is missing. Paste the link.",
        );
      }
      if (delivery.status === "NEEDS_ACTION") {
        throw problem(
          "INVALID",
          "This place is published by hand, so there is nothing to send. Publish it there, and paste the link.",
        );
      }
      const place = state.destinations.find(
        (one) => one.channelId === delivery.channelId,
      );
      if (place && pointsToMain(place.role) && isWithdrawn(state)) {
        throw problem(
          "ONLY_SKIP",
          "The article was taken off the blog, so this has nothing to point to. Leave it out.",
        );
      }
      if (!delivery.approved) {
        throw refusal(new DeliveryNotApproved(), POST_WORDS);
      }
      const proof = await wantNow(ledger, found.row, delivery);
      await record(call, found, { status: "QUEUED", proof });
    },
    // Somebody was faster, or pressed twice.
    ({ status }) =>
      status === "QUEUED" || status === "WAITING" || status === "SENDING",
  );
};

/** The link that the person gives, checked before anything is locked. */
async function linkFrom(call: Deciding): Promise<string | null> {
  const { postId, channelId, url, hasOpened } = call.args;
  const at = await requirePostToRead(call, postId);
  requireRole(at, "handleDelivery");
  const delivery = deliveryIn(at, channelId);
  // Before they are asked about the link, which would be for nothing.
  if (delivery.status !== "SENT") requireSeen(call.args, delivery);
  const key = [at.actor.id, postId, channelId].join(" ");
  const word = { hasOpened: hasOpened ?? false, key };
  if (channelId === BLOG) {
    // Masthead knows where it is, and the person only that it is there.
    const own = await addressOnBlog(call.subgraph, postId);
    if (own === undefined) return null;
    const address = { key: "address", value: new URL(own).origin };
    const link = url?.trim() || own;
    const place = { name: "the blog", settings: [address] };
    return checkedLink(link, { ...place, isOwn: link === own }, word);
  }
  if (url == null || url.trim() === "") return null;
  const { channels } = at.publication.state.global;
  const channel = channels.find(({ id }) => id === channelId);
  const { name, settings } = channel ?? { name: "the channel", settings: [] };
  return checkedLink(url, { name, settings }, word);
}

/** What a person is asked about, as nobody else can know it. */
const isAsked = ({ status }: Delivery) =>
  ["UNCLEAR", "NEEDS_ACTION", "FAILED"].includes(status);

/**
 * Whether somebody can say that it is there. While publishing is turned off,
 * they can of all that isn't sent: after a restore, it can have gone out since
 * the backup, whatever the post says.
 */
const canBeThere = (delivery: Delivery) =>
  isAsked(delivery) ||
  (isTurnedOff() && !["SENT", "SKIPPED"].includes(delivery.status));

/**
 * When it went out, for the teasers that wait for it. What people publish by hand
 * is out once they say so, however late that is. Of what Masthead sends itself, it
 * is the earliest that it can have been if nobody knows, and never the moment in
 * which somebody says that it is there: after a restore that can be days later,
 * and its teasers can be out as well.
 */
function outAt({ at, delivery, row, rows, kind, isOut }: AtDelivery): string {
  if (kind === "handoff") return now();
  const result = resultIn(row);
  const known =
    result?.kind === "sent" || result?.kind === "earlier"
      ? result.at
      : undefined;
  const isSent = isOut || delivery.status === "UNCLEAR" || row?.unsure;
  const tried = row?.unsure_since ?? row?.handed_at;
  const sentAt = known ?? (isSent || isTurnedOff() ? tried : undefined);
  if (sentAt != null) return sentAt;
  const { global } = at.post.state;
  const moduleOf = modulesOf(at.publication.state.global);
  // Not by the row: that has the last time that somebody wanted it.
  const others = rows.filter((one) => one !== row);
  const due = dueOf(global, delivery.channelId, others, moduleOf);
  return due === null ? delivery.at : new Date(due).toISOString();
}

async function confirm(call: Deciding) {
  const url = await linkFrom(call);
  const task = async (found: AtDelivery, ledger: Ledger) => {
    const { at, delivery, row, kind } = found;
    const { channelId } = delivery;
    if (kind === "blog" && url === null) {
      throw problem(
        "INVALID",
        "Masthead puts articles on the blog itself. Send it again, or leave it out.",
      );
    }
    if (!canBeThere(delivery)) {
      throw problem(
        "INVALID",
        "This hasn't been sent yet, so it can't be there. Reload the page.",
      );
    }
    const settings = at.publication.state.global;
    if (url === null && isAwaited(at.post.state.global, settings, channelId)) {
      throw problem(
        "LINK_NEEDED",
        "Other places wait for its link. Paste it, or leave those places out first.",
      );
    }
    const result = noted({
      ...{ kind: "sent", at: outAt(found) },
      ...(url !== null && { url }),
    });
    await record(call, found, { status: "SENT", url });
    if (row) await ledger.change(row, { ...result, noted: true });
  };
  const isDone = (delivery: Delivery) =>
    delivery.status === "SENT" && (url === null || delivery.url === url);
  return decide(call, task, isDone, isTurnedOff());
}

/** A hand-over changes the row less often than that. */
const TURNS = 5;

/**
 * Takes the article from the readers, whose pages go by the row. It comes before
 * anything in the post, so the article is gone whatever happens then, and the
 * publisher finishes the rest.
 *
 * The locks don't stop a hand-over that is on its way: it writes down what it
 * knows. Then the row is read again.
 */
async function hide(
  ledger: Ledger,
  { at }: Pick<AtDelivery, "at">,
): Promise<Row | undefined> {
  const { header, state } = at.post;
  for (let turn = 0; turn < TURNS; turn++) {
    const rows = await ledger.rowsOf(header.id);
    const row = inRound(rows, BLOG, state.global.publishRound);
    if (!row || row.off_at !== null) return row;
    const off = { off_at: now(), off_by: at.actor.id, noted: false };
    const hidden = await ledger.change(row, off);
    if (hidden) return hidden;
  }
  throw problem(
    "CONFLICT",
    "The article is still on the blog, as something else has happened to it at the same time. Take it down once more.",
  );
}

/**
 * That a place which is left out isn't out. If the post itself says that it may
 * be, the row has to remember that, or a new round would send it again: after a
 * restore, the row can be from before the send.
 */
async function proofFor(
  ledger: Ledger,
  row: Row,
  { status, at }: Delivery,
): Promise<NeverOut | undefined> {
  const proof = proofOf(row);
  if (!proof || !["SENDING", "UNCLEAR"].includes(status)) return proof;
  const unsure_since = row.handed_at ?? row.claimed_at ?? at;
  if (!(await ledger.change(row, { unsure: true, unsure_since }))) {
    throw conflict();
  }
  return undefined;
}

/** Leaves the blog out, before the article has counted as sent. */
async function takeDown(
  call: Asking,
  { at, delivery, rows }: Pick<AtDelivery, "at" | "delivery" | "rows">,
  ledger: Ledger,
): Promise<void> {
  const row = await hide(ledger, { at });
  if (!row) throw conflict();
  const proof = await proofFor(ledger, row, delivery);
  const state = at.post.state.global;
  const settings = at.publication.state.global;
  const others = isBlogMain(state)
    ? leftOutWithNote(state, settings, rows, isLeftOutWithMain)
    : [];
  const note: LeftOut = proof ? { proof } : { error: BLOG_LEFT_OUT };
  await record(call, { at, delivery }, { status: "SKIPPED", ...note }, others);
}

/**
 * Leaves a place out. What is out can't be left out any more, so it counts as
 * sent, or the post could become a draft that goes out a second time. Only the
 * blog can take back what readers have, at any time.
 */
const skip = (call: Deciding) =>
  decide(
    call,
    async (found, ledger) => {
      const { at, delivery, row, rows, isOut } = found;
      const state = at.post.state.global;
      const settings = at.publication.state.global;
      if (!row) throw conflict();
      if (delivery.channelId === BLOG) return takeDown(call, found, ledger);
      if (!isOut) {
        const proof = await proofFor(ledger, row, delivery);
        const isMain = state.destinations.some(
          ({ channelId, role }) =>
            channelId === delivery.channelId && role === "MAIN",
        );
        const others = isMain
          ? leftOutWithNote(state, settings, rows, isLeftOutWithMain)
          : [];
        const note = noteOf(settings, row, proof);
        await record(call, found, { status: "SKIPPED", ...note }, others);
        return;
      }
      if (isAwaited(at.post.state.global, settings, delivery.channelId)) {
        throw problem(
          "OUT_ALREADY",
          "This is out already. Paste its link. Leave out the places that wait for it, if there is none.",
        );
      }
      await record(call, found, { status: "SENT" });
    },
    ({ status, url }) =>
      status === "SKIPPED" || (status === "SENT" && url === null),
    // Of a channel it never gets clear then, and may say so since the moment of
    // a backup.
    call.args.channelId === BLOG || isTurnedOff(),
    // Also if the post couldn't be written: the article is gone by then.
  ).finally(() => tellSite(call.args.postId));

/** Whether readers have the article, or will in a moment, before it is sent. */
const isOnBlog = ({ status }: Delivery, row: Row | undefined): boolean =>
  status === "SENDING" ||
  (row !== undefined && (row.off_at !== null || mayBeRead(row)));

/**
 * Readers have an article from its hand-over on, and it counts as sent once a
 * site of one's own shows it. Before that, taking it down leaves the place out:
 * no teaser has gone out, so the post can be corrected and published again.
 */
async function takeOffBlog(call: Asking & { args: { postId: string } }) {
  const { postId } = call.args;
  const ledger = ledgerOf(call.subgraph);
  const answer = await withPosts(
    call,
    [postId],
    "publication",
    async ([at]) => {
      requireRole(at, "takeOffBlog");
      const state = at.post.state.global;
      const { contentRevision, publishRound } = state;
      const delivery = state.deliveries.find(
        ({ channelId }) => channelId === BLOG,
      );
      const all = await ledger.rowsOf(postId);
      const rows = all.filter(({ round }) => round === publishRound);
      const row = inRound(rows, BLOG, publishRound);
      if (delivery && !isFinal(delivery) && isOnBlog(delivery, row)) {
        const made = await rowsFor(ledger, at, all);
        await takeDown(call, { at, delivery, rows: made }, ledger);
      } else {
        const who = { by: { id: at.actor.id }, at: now() };
        const steps = [
          ...(isBlogMain(state) && state.status === "PUBLISHING"
            ? leftOutWithNote(state, at.publication.state.global, rows)
            : []),
          actions.takeOffBlog(who),
        ];
        rehearse(Post, at.post, steps);
        await hide(ledger, { at });
        await write(call.request, Post, at.post, steps);
      }
      return changed(call, postId, contentRevision);
    },
  ).finally(() => tellSite(postId));
  wake(postId);
  return answer;
}

// ── what they need to know ────────────────────────────────────────────────

/** For less than that, nobody needs to know that a post can't be found. */
const LOST_MS = 5 * 60_000;

const heldOf = ({ post_id, reason, since, passes }: Held) => ({
  ...{ postId: post_id, reason, since, passes },
});

async function deliveriesOf(call: Asking & { args: { postId: string } }) {
  const { postId } = call.args;
  const at = await requirePostToRead(call, postId);
  requireRole(at, "handleDelivery");
  const ledger = ledgerOf(call.subgraph);
  const state = at.post.state.global;
  const settings = at.publication.state.global;
  const moduleOf = modulesOf(settings);
  const rows = await ledger.rowsOf(postId);
  const copies = await ledger.copiesOf(postId, state.publishRound);
  const overdue = linkOverdue(state, moduleOf, new Date());
  const main = state.destinations.find(({ role }) => role === "MAIN");
  const link = state.deliveries.find(
    ({ channelId }) => channelId === main?.channelId,
  )?.url;
  const held = await ledger.held(postId);
  const onBlog = await addressOnBlog(call.subgraph, postId);
  const waiting = new Set<string>();
  for (const delivery of state.deliveries) {
    const row = rows.find((one) => one.channel_id === delivery.channelId);
    if (await isWaiting(row, delivery)) waiting.add(delivery.channelId);
  }

  /** The text as it goes out, to copy it or to recognise it there. */
  const textOf = (channelId: string, role: string | undefined) => {
    const row = rows.find((one) => one.channel_id === channelId);
    const sealed = copies.find(
      ({ id, content_hash }) =>
        id === row?.copy_id && content_hash === row.content_hash,
    );
    const whole = sealed && (JSON.parse(sealed.copy) as Copy);
    if (!whole || !isComplete(whole)) return null;
    const copy = channelId === BLOG ? forReaders(whole) : whole;
    try {
      const to = role && pointsToMain(role) ? (link ?? undefined) : undefined;
      const input = inputOf(copy, to, mediaBaseOf(call.subgraph));
      const { title, text, html, markdown, excerpt, tags, media } = input;
      return {
        ...{ title, text, html, markdown, excerpt, tags, link: to ?? null },
        media: media.map(({ url, alt, kind, mimeType }) => ({
          ...{ url, alt, kind, mimeType },
        })),
      };
    } catch (error) {
      if (error instanceof LinkLeft || error instanceof ForeignImage) {
        return null;
      }
      throw error;
    }
  };

  return {
    postId,
    held: held ? heldOf(held) : null,
    deliveries: state.deliveries.map((delivery) => {
      const { channelId, status, error, url, attempts, approved } = delivery;
      const row = rows.find(
        (one) =>
          one.channel_id === channelId && one.round === state.publishRound,
      );
      const channel = settings.channels.find(({ id }) => id === channelId);
      const module = channel && moduleById(channel.moduleId);
      const role = state.destinations.find(
        (one) => one.channelId === channelId,
      )?.role;
      const isOut = resultIn(row)?.kind === "sent";
      const byHand =
        module?.delivery.kind === "handoff" ? module.delivery : null;
      const mayBeThere = canBeThere(delivery);
      const isOff =
        role !== undefined && pointsToMain(role) && isWithdrawn(state);
      const awaited = isAwaited(state, settings, channelId);
      const from = releaseTime(state, channelId, moduleOf);
      const planned = Math.max(
        from ?? 0,
        Date.parse(row?.not_before ?? "") || 0,
      );
      return {
        ...{ channelId, channel: channel?.name ?? null },
        ...{ status, error, url, attempts, at: delivery.at },
        triedAt: row?.handed_at ?? null,
        account: row?.account ?? channel?.accountLabel ?? null,
        nextTryAt: from === null ? null : new Date(planned).toISOString(),
        isOverdue: overdue.includes(channelId),
        canRetry:
          (status === "UNCLEAR" || status === "FAILED") &&
          approved &&
          !isOff &&
          !waiting.has(channelId),
        stillWaiting: waiting.has(channelId) ? STILL_WAITING : null,
        canConfirm:
          mayBeThere &&
          approved &&
          (channelId !== BLOG || onBlog !== undefined),
        needsLink: mayBeThere && awaited,
        canSkip:
          !isFinal(delivery) &&
          (channelId === BLOG ||
            ((status !== "SENDING" || isTurnedOff()) && !(isOut && awaited))),
        where:
          (channelId === BLOG ? onBlog : undefined) ??
          channel?.settings.find(({ key }) => key === "address")?.value ??
          byHand?.openUrl ??
          null,
        steps: status === "NEEDS_ACTION" && !isOut ? (byHand?.steps ?? []) : [],
        copy: mayBeThere ? textOf(channelId, role) : null,
      };
    }),
  };
}

// ── GraphQL ───────────────────────────────────────────────────────────────

const DELIVERY = {
  postId: POST_ID,
  channelId: ph.OID({ required: true }),
  seenAt: ph.DateTime({
    required: true,
    description:
      "The delivery's `at` as the person has it before them. If something has happened to it since, the answer is `CONFLICT`: they decide about what they have seen.",
  }),
  seenStatus: ph.String({
    description:
      "The delivery's `status` as the person has it before them, which is compared as well.",
  }),
};
const LINK = {
  hasOpened: ph.Boolean({
    description:
      "The person has opened the link in a private window, and the post is there. Counts only once they were asked with `LINK_UNSURE` about exactly this link: because its server doesn't let Masthead look, or because the channel has no address to compare it with. If the Switchboard has restarted since, they are asked once more.",
  }),
};
const CHANGE = ph.ref(MastheadPostChange, { required: true });

const requireAdmin = async (
  { args, request, subgraph }: Asking & { args: { driveId: string } },
  action: Action,
) => {
  const driveId = await requireDrive(subgraph, request, args.driveId);
  const member = await lookTwice(driveId, () =>
    requireMember(subgraph, request, driveId),
  );
  requireRole(member, action);
  return member;
};

export const deliveryEntries = <TSubgraph extends BaseSubgraph>(
  schema: SchemaBuilder<TSubgraph>,
): SubgraphSchemaEntry<TSubgraph>[] => [
  schema.mutation("mastheadRetryDelivery", {
    description:
      "Sends a post to a channel once more, after it failed, or after somebody has looked there and it isn't there. Pressed twice, it counts once. `STILL_WAITING` comes while an earlier send of the post to this channel can still arrive: they look once that is over.",
    args: DELIVERY,
    type: CHANGE,
    resolve: retry,
  }),

  schema.mutation("mastheadConfirmDelivery", {
    description:
      "Somebody has looked, and the post is there. `LINK_NEEDED` comes if teasers or copies wait for its link.",
    args: {
      ...DELIVERY,
      url: ph.String({ description: "Its link, if there is one." }),
      ...LINK,
    },
    type: CHANGE,
    resolve: confirm,
  }),

  schema.mutation("mastheadSaveLink", {
    description:
      "The link of what somebody has published by hand, or of a post that is out and gave no link. It has to be on the channel's address, lead to no draft, and answer. If the channel has no address, `LINK_UNSURE` names the link's host and asks once. What waits for it goes out then, after its delay. If Masthead sent the post itself, that has to be less than two hours ago, or it asks first.",
    args: {
      ...DELIVERY,
      url: ph.String({ required: true }),
      ...LINK,
    },
    type: CHANGE,
    resolve: confirm,
  }),

  schema.mutation("mastheadSkipDelivery", {
    description:
      "Leaves a place out, and while publishing is turned off also one that is on its way. With a main place, its teasers and the copies that wait for it are left out, too. If nothing went out, the post is a draft again, and its `returnReason` says what may be out all the same. A place that is out, and only has no link, becomes `SENT` instead. The blog can be left out until it is `SENT`: readers then have the article no longer.",
    args: DELIVERY,
    type: CHANGE,
    resolve: skip,
  }),

  schema.mutation("mastheadTakeOffBlog", {
    description:
      "Takes an article off the blog, also while publishing is turned off. What waits for it is left out. What other places already have stays there. Readers have an article from `SENDING` on: until it is `SENT`, this leaves the blog out, and the post is a draft again if nothing else is out.",
    args: { postId: POST_ID },
    type: CHANGE,
    resolve: takeOffBlog,
  }),

  schema.query("mastheadDeliveries", {
    description:
      "What an editor needs to decide about a post's deliveries: where to look, when it was tried and with which account, and what can be done.",
    args: { postId: POST_ID },
    type: ph.ref(MastheadDeliveries, { required: true }),
    resolve: deliveriesOf,
  }),

  schema.query("mastheadHeld", {
    description:
      "For admins: the posts that Masthead doesn't publish although they are due, and why.",
    args: CALL,
    type: ph.list(ph.ref(MastheadHeld, { required: true }), { required: true }),
    resolve: async (call) => {
      const { publication } = await requireAdmin(call, "manageMembers");
      const { id } = publication.header;
      const held = await ledgerOf(call.subgraph).heldIn(id);
      const index = sharedIndex();
      const since = new Date(Date.now() - LOST_MS);
      const lost = index ? await missingSince(index, since) : [];
      return [
        ...held.map(heldOf),
        ...lost
          .filter((one) => one.publication_id === id && one.id !== id)
          .map((one) => ({
            ...{ postId: one.id, reason: LOST_FOR_NOW },
            ...{ since: one.since, passes: true },
          })),
      ];
    },
  }),
];
