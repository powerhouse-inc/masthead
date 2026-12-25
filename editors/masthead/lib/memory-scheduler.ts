/** The scheduler and the publisher in memory: every channel says yes. */
import { fingerprint } from "../../../document-models/post/fingerprint.js";
import { Post } from "../../../document-models/post/index.js";
import { firstDeliveries, releasable } from "../../../lib/deliveries.js";
import type { Memory } from "./memory-newsroom.js";
import { played, Refused, type PostStep } from "./memory-posts.js";
import type { Channel, PostDoc } from "./newsroom.js";
import { isApproved } from "./standing.js";
import { HOUR } from "./time.js";

const { actions } = Post;

/** So long a pretended send takes. */
const SENDING = 1300;
/** After a pause of the server a post still goes out, up to this late. */
const GRACE = 2 * HOUR;

export function sendDue(memory: Memory) {
  if (!memory.isOnline()) return;
  for (const post of memory.posts()) {
    if (isDue(post, memory.now())) start(memory, post);
    else if (post.state.status === "PUBLISHING") deliver(memory, post);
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

function deliver(memory: Memory, { id, state }: PostDoc) {
  const at = memory.iso();
  const record = (
    channelId: string,
    result: Omit<
      Parameters<typeof actions.recordDelivery>[0],
      "at" | "channelId" | "attempts"
    >,
    attempts: number,
  ) =>
    memory.save(id, (stored) =>
      played(
        stored,
        actions.recordDelivery({ channelId, attempts, at, ...result }),
      ),
    );

  const now = new Date(memory.now());
  for (const channelId of releasable(state, memory.moduleOf, now)) {
    const isByHand = memory.moduleOf(channelId)?.delivery.kind === "handoff";
    const status = isByHand ? "NEEDS_ACTION" : "SENDING";
    record(channelId, { status }, isByHand ? 0 : 1);
  }
  for (const { channelId, status, at: since, attempts } of state.deliveries) {
    if (status !== "SENDING") continue;
    if (memory.now() - Date.parse(since) < SENDING) continue;
    const channel = memory.channel(channelId);
    if (channel?.connectionState === "CONNECTED") {
      const url = linkOf(channel, state.slug ?? id, memory);
      record(channelId, { status: "SENT", url }, attempts);
    } else {
      const name = channel?.name ?? "This channel";
      const error = `${name} needs a new sign-in. Nothing was posted.`;
      record(channelId, { status: "FAILED", error }, attempts);
    }
  }
}

function linkOf(channel: Channel, slug: string, memory: Memory) {
  if (channel.moduleId !== "blog") {
    return `https://${channel.moduleId}.example/${slug}`;
  }
  return `https://${memory.publication().state.slug}.example/${slug}`;
}
