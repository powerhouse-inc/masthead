/**
 * Which delivery of a post may go out now. Shared by the API and the browser
 * app: pure, with the time passed in.
 */
import type { SourceOf } from "document-model";
import type { PostState } from "../document-models/post/v1/definition.js";
import { pointsToMain } from "../document-models/shared/checks.js";
import type { IntegrationModule } from "../integrations/types.js";

type State = SourceOf<typeof PostState>;
type Destination = State["destinations"][number];
type Delivery = State["deliveries"][number];

/** The module of a channel. */
export type ModuleOf = (channelId: string) => IntegrationModule | undefined;

const BLOG = "blog";
const MINUTE = 60_000;
const LINK_DEADLINE = 24 * 60 * MINUTE;

/** After a pause of the server a post still goes out, up to this late. */
export const GRACE = 120 * MINUTE;

/**
 * Teasers need the main post's link, and so do copies that name it as
 * canonical. A copy of unknown kind waits too, to be on the safe side.
 */
export function waitsForLink(
  { channelId, role }: Pick<Destination, "channelId" | "role">,
  moduleOf: ModuleOf,
): boolean {
  if (!pointsToMain(role)) return false;
  return role === "TEASER" || (moduleOf(channelId)?.content.canonical ?? true);
}

/** The status of each delivery when publishing starts. */
export function firstDeliveries(
  destinations: readonly Destination[],
  moduleOf: ModuleOf,
): { channelId: string; status: "QUEUED" | "WAITING" }[] {
  return destinations.map((destination) => ({
    channelId: destination.channelId,
    status: waitsForLink(destination, moduleOf) ? "WAITING" : "QUEUED",
  }));
}

/** Whether the post's main place was the blog and it was taken off it. */
export const isWithdrawn = (
  post: Pick<State, "offBlogAt" | "destinations">,
  main = post.destinations.find(({ role }) => role === "MAIN"),
): boolean => post.offBlogAt !== null && main?.channelId === BLOG;

/** Each destination whose delivery hasn't been tried or is to be tried again. */
function pending(post: State) {
  if (post.status !== "PUBLISHING") return [];
  return post.destinations.flatMap((destination) => {
    const delivery = post.deliveries.find(
      (candidate) => candidate.channelId === destination.channelId,
    );
    return delivery?.status === "QUEUED" || delivery?.status === "WAITING"
      ? [{ destination, delivery }]
      : [];
  });
}

function mainOf(post: State) {
  const destination = post.destinations.find(({ role }) => role === "MAIN");
  const delivery: Delivery | undefined = post.deliveries.find(
    ({ channelId }) => channelId === destination?.channelId,
  );
  return { destination, delivery };
}

/**
 * From when on a place may get the post, in the time of `Date`, or null as long
 * as nobody knows, because it waits for a person or for the main post's link.
 */
export function releaseTime(
  post: State,
  channelId: string,
  moduleOf: ModuleOf,
): number | null {
  if (post.publishingStartedAt == null) return null;
  const found = pending(post).find(
    ({ destination }) => destination.channelId === channelId,
  );
  if (!found?.delivery.approved) return null;
  const { destination } = found;
  const main = mainOf(post);
  if (pointsToMain(destination.role) && isWithdrawn(post, main.destination)) {
    return null;
  }
  let from = Date.parse(post.publishingStartedAt);
  if (waitsForLink(destination, moduleOf)) {
    if (main.delivery?.status !== "SENT" || !main.delivery.url) return null;
    from = Date.parse(main.delivery.at);
  }
  return from + destination.delayMinutes * MINUTE;
}

/**
 * The channels to send to now, in the order of the destinations. This is the
 * only gate before a send.
 */
export const releasable = (
  post: State,
  moduleOf: ModuleOf,
  now: Date,
): string[] =>
  pending(post)
    .map(({ destination }) => destination.channelId)
    .filter((channelId) => {
      const from = releaseTime(post, channelId, moduleOf);
      return from !== null && now.getTime() >= from;
    });

/**
 * The teasers and copies that have waited 24 hours for a link which the main
 * place didn't give, so that a person can be asked. Once the main place is
 * skipped, the queued copies that need its link are named at once: the link
 * will never come.
 */
export function linkOverdue(
  post: State,
  moduleOf: ModuleOf,
  now: Date,
): string[] {
  const { destination, delivery } = mainOf(post);
  if (delivery === undefined || isWithdrawn(post, destination)) return [];
  const needLink = pending(post).filter((entry) =>
    waitsForLink(entry.destination, moduleOf),
  );
  if (delivery.status === "SKIPPED") {
    // Teasers, and copies that were still waiting, were skipped with it.
    return needLink
      .filter(
        (entry) =>
          entry.destination.role === "COPY" &&
          entry.delivery.status === "QUEUED",
      )
      .map((entry) => entry.destination.channelId);
  }
  const stuck =
    ["NEEDS_ACTION", "NEEDS_APPROVAL", "UNCLEAR", "FAILED"].includes(
      delivery.status,
    ) ||
    (delivery.status === "SENT" && !delivery.url);
  if (!stuck || now.getTime() < Date.parse(delivery.at) + LINK_DEADLINE) {
    return [];
  }
  return needLink.map((entry) => entry.destination.channelId);
}
