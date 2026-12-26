/** The scheduler and the publisher in memory: every channel says yes. */
import { fingerprint } from "../../../document-models/post/fingerprint.js";
import { Post } from "../../../document-models/post/index.js";
import { blocking, problems } from "../../../lib/compose.js";
import { firstDeliveries, releasable } from "../../../lib/deliveries.js";
import type { Memory } from "./memory-newsroom.js";
import { played, Refused, type PostStep } from "./memory-posts.js";
import type { Channel, PostDoc } from "./newsroom.js";
import { GRACE } from "./runsheet.js";
import { isApproved } from "./standing.js";

const { actions } = Post;

/** So long a pretended send takes. */
const SENDING = 1300;

/** Starts what is due, and sends to every place whose time has come. */
export function lookForDue(memory: Memory) {
  if (!memory.isOnline()) return;
  for (const post of memory.posts()) {
    if (isDue(post, memory.now())) start(memory, post);
  }
  for (const post of memory.posts()) {
    if (post.state.status === "PUBLISHING") send(memory, post);
  }
}

/** Answers for the channels that are being sent to. */
export function finishSends(memory: Memory) {
  if (!memory.isOnline()) return;
  for (const post of memory.posts()) {
    if (post.state.status === "PUBLISHING") finish(memory, post);
  }
}

const WAITING = new Set(["IDEA", "DRAFT", "IN_REVIEW", "CHANGES_REQUESTED"]);

const isDue = ({ state }: PostDoc, now: number) =>
  state.schedule != null &&
  (state.status === "APPROVED" || WAITING.has(state.status)) &&
  Date.parse(state.schedule.slotAt) <= now;

function start(memory: Memory, { id, state }: PostDoc) {
  const at = memory.iso();
  const slotAt = Date.parse(state.schedule!.slotAt);
  const step = (action: PostStep) =>
    memory.save(id, (stored) => played(stored, action));
  if (!isApproved(state, memory.rules())) {
    step(actions.markMissed({ reason: "NOT_APPROVED", at }));
  } else if (memory.now() - slotAt > GRACE) {
    step(actions.markMissed({ reason: "TOO_LATE", at }));
  } else {
    const rules = memory.rules();
    try {
      step(
        actions.startPublishing({
          deliveries: firstDeliveries(state.destinations, memory.moduleOf),
          contentHash: fingerprint(state),
          rules: { ...rules, reviewers: [...rules.reviewers] },
          at,
        }),
      );
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      // Approved, but after the slot.
      step(actions.markMissed({ reason: "NOT_APPROVED", at }));
    }
  }
}

type Result = Omit<
  Parameters<typeof actions.recordDelivery>[0],
  "at" | "channelId"
>;

const record = (
  memory: Memory,
  postId: string,
  channelId: string,
  result: Result,
) =>
  memory.save(postId, (stored) =>
    played(
      stored,
      actions.recordDelivery({ channelId, at: memory.iso(), ...result }),
    ),
  );

function send(memory: Memory, { id, state }: PostDoc) {
  const now = new Date(memory.now());
  const due = releasable(state, memory.moduleOf, now);
  if (due.length === 0) return;
  // `finish` finds out whether the channel works.
  const fine = (channelId: string) => ({
    enabled: true,
    connected: true,
    settings: memory.channel(channelId)?.settings,
  });
  const found = blocking(problems(state, memory.moduleOf, fine));
  for (const channelId of due) {
    // The real server asks as well before it sends anything.
    const problem = found.find((one) => one.channelId === channelId);
    if (problem) {
      const error = `${problem.message} Nothing was posted.`;
      record(memory, id, channelId, { status: "FAILED", error, attempts: 0 });
      continue;
    }
    const isByHand = memory.moduleOf(channelId)?.delivery.kind === "handoff";
    const status = isByHand ? "NEEDS_ACTION" : "SENDING";
    record(memory, id, channelId, { status, attempts: isByHand ? 0 : 1 });
  }
}

function finish(memory: Memory, { id, state }: PostDoc) {
  for (const { channelId, status, at: since, attempts } of state.deliveries) {
    if (status !== "SENDING") continue;
    if (memory.now() - Date.parse(since) < SENDING) continue;
    const channel = memory.channel(channelId);
    if (channel && memory.isRefusing(channelId)) {
      const error = `${channel.name} didn’t take it: it has had these words already. Nothing was posted.`;
      record(memory, id, channelId, { status: "FAILED", error, attempts });
    } else if (channel?.enabled && channel.connectionState === "CONNECTED") {
      const url = linkOf(channel, state.slug ?? id, memory);
      record(memory, id, channelId, { status: "SENT", url, attempts });
    } else {
      const name = channel?.name ?? "This channel";
      const error = channel?.enabled
        ? `${name} has to be connected again. Nothing was posted.`
        : `${name} is switched off. Nothing was posted.`;
      record(memory, id, channelId, { status: "FAILED", error, attempts });
    }
  }
}

function linkOf(channel: Channel, slug: string, memory: Memory) {
  if (channel.moduleId !== "blog") {
    return `https://${channel.moduleId}.example/${slug}`;
  }
  return `https://${memory.publication().state.slug}.example/${slug}`;
}
