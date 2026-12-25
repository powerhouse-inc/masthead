/**
 * What the server would do with a post, by the documents' reducers, `lib/` and
 * the publication's state alone. It must not import how the app reads a post
 * (`standing`, `places`, `rulesOf` and so on), since the app is compared with it.
 */
import type { ReviewRules } from "../../../document-models/post/approval.js";
import { fingerprint } from "../../../document-models/post/fingerprint.js";
import { Post } from "../../../document-models/post/index.js";
import type { IntegrationModule } from "../../../integrations/types.js";
import { blocking, problems } from "../../../lib/compose.js";
import {
  firstDeliveries,
  releasable,
  type ModuleOf,
} from "../../../lib/deliveries.js";
import { can } from "../../../lib/roles.js";
import {
  played,
  Refused,
  type PostStep,
  type StoredPost,
} from "../lib/memory-posts.js";
import type { PostState, PublicationState } from "../lib/newsroom.js";

const { actions } = Post;
const MINUTE = 60_000;
const FINE = { enabled: true, connected: true };

/** Later than any delay. */
export const NEVER = new Date("2099-01-01T00:00:00Z");
export const iso = (at: number) => new Date(at).toISOString();
export const stateOf = (stored: StoredPost) => stored.document.state.global;

/** The post after the step, or null if the document refuses it. */
export function after(stored: StoredPost, step: PostStep): StoredPost | null {
  try {
    return played(stored, step);
  } catch (error) {
    if (error instanceof Refused) return null;
    throw error;
  }
}

/** When a place gets the post. */
export type Sent = number | "once there is a link" | "never";

export type RealServer = ReturnType<typeof realServer>;

export function realServer(
  publication: PublicationState,
  modules: readonly IntegrationModule[],
) {
  const channel = (id: string) =>
    publication.channels.find((one) => one.id === id);
  const moduleOf: ModuleOf = (channelId) =>
    modules.find(({ id }) => id === channel(channelId)?.moduleId);
  const rules = {
    requiredApprovals: publication.requiredApprovals,
    allowSelfApproval: publication.allowSelfApproval,
    reviewers: publication.members
      .filter(({ role }) => can(role, "review", false))
      .map(({ id }) => id),
  } satisfies ReviewRules;

  /** Whether the channel takes anything at all. */
  const works = (channelId: string) => {
    const found = channel(channelId);
    return (
      found?.enabled === true &&
      found.connectionState === "CONNECTED" &&
      moduleOf(channelId) !== undefined
    );
  };
  /** Whether the place takes this text, by the check before each review. */
  const fits = (state: PostState, channelId: string) =>
    !blocking(problems(state, moduleOf, () => FINE)).some(
      (one) => one.channelId === channelId && one.code !== "channel-gone",
    );
  const takes = (state: PostState, channelId: string) =>
    works(channelId) && fits(state, channelId);

  /** The post once it is being published, or null if the document says no. */
  const started = (stored: StoredPost, at: number) =>
    after(stored, (state) =>
      actions.startPublishing({
        deliveries: firstDeliveries(state.destinations, moduleOf),
        contentHash: fingerprint(state),
        rules,
        at: iso(at),
      }),
    );

  const due = (state: PostState, at: number | Date) =>
    releasable(state, moduleOf, new Date(at));

  /** When each place gets it, if the server looks every minute from `at`. */
  function sending(from: StoredPost, at: number): Map<string, Sent> {
    const sent = new Map<string, Sent>();
    let post = from;
    const state = stateOf(from);
    const { destinations } = state;
    const delays = new Set([0, ...destinations.map((one) => one.delayMinutes)]);
    for (const delay of [...delays].sort((one, other) => one - other)) {
      const time = at + delay * MINUTE;
      // Twice, for what follows a main place that was sent just now.
      for (let look = 0; look < 2; look++) {
        for (const channelId of due(stateOf(post), time)) {
          sent.set(channelId, takes(state, channelId) ? time : "never");
          deliver(channelId, time);
        }
      }
    }
    function deliver(channelId: string, time: number) {
      const byHand = moduleOf(channelId)?.delivery.kind === "handoff";
      const status = !takes(state, channelId)
        ? "FAILED"
        : byHand
          ? "NEEDS_ACTION"
          : "SENT";
      const url = `https://${channelId}.example/post`;
      post = played(
        post,
        actions.recordDelivery({
          channelId,
          status,
          attempts: 1,
          at: iso(time),
          ...(status === "SENT" ? { url } : {}),
          ...(status === "FAILED" ? { error: "No." } : {}),
        }),
      );
    }
    const main = destinations.find(({ role }) => role === "MAIN")?.channelId;
    const asksForLink = stateOf(post).deliveries.some(
      (one) => one.channelId === main && one.status === "NEEDS_ACTION",
    );
    for (const { channelId } of destinations) {
      if (sent.has(channelId)) continue;
      const mayStill = asksForLink && takes(state, channelId);
      sent.set(channelId, mayStill ? "once there is a link" : "never");
    }
    return sent;
  }

  return { rules, moduleOf, works, fits, takes, started, due, sending };
}
