/**
 * The last version of a post that was approved, so that people see which words
 * are new since. A document keeps only its hash. This is for looking: nothing
 * is published from it, and nobody's approval is decided by it.
 */
import { canonicalJson, type GlobalStateOf } from "document-model";
import {
  destinationFingerprint,
  fingerprint,
} from "../../document-models/post/fingerprint.js";
import type { Post } from "../../document-models/post/index.js";
import type { PostTables } from "./post-tables.js";

type State = GlobalStateOf<typeof Post>;
type Delivery = State["deliveries"][number];

/** A place whose text was changed and approved after publishing had started. */
interface ApprovedPlace extends Pick<
  Delivery,
  "channelId" | "contributors" | "reviews"
> {
  contentHash: string;
  approvedAt: string;
}

/** All that an approval covers, and who wrote and approved it. */
export interface ApprovedVersion extends Pick<
  State,
  | "title"
  | "slug"
  | "excerpt"
  | "body"
  | "tags"
  | "media"
  | "coverId"
  | "destinations"
  | "contentRevision"
  | "contributors"
  | "reviews"
> {
  /** What the approvals of the post name. */
  contentHash: string;
  approvedAt: string;
  /** They are in `destinations` as they were approved last. */
  changedPlaces: ApprovedPlace[];
}

/** The post as it is, which is approved. */
function versionOf(post: State): ApprovedVersion {
  const { title, slug, excerpt, body, tags, media, coverId } = post;
  const { destinations, contentRevision, contributors, reviews } = post;
  return {
    ...{ title, slug, excerpt, body, tags, media, coverId },
    ...{ destinations, contentRevision, contributors, reviews },
    contentHash: fingerprint(post),
    approvedAt: post.approvedAt ?? "",
    changedPlaces: [],
  };
}

const hasOwnReviews = ({ contributors }: Delivery) => contributors.length > 0;

/**
 * The version that is approved with the post as it is now. `last` is the one
 * before, for whatever isn't approved at the moment.
 */
export function approvedWith(
  post: State,
  last?: ApprovedVersion,
): ApprovedVersion | undefined {
  if (post.status === "APPROVED") return versionOf(post);
  if (post.publishingStartedAt === null) return last;
  // From then on only the places that were refused can change.
  const base = last ?? versionOf(post);
  const changed = post.deliveries.filter(
    (delivery) => delivery.approved && hasOwnReviews(delivery),
  );
  if (changed.length === 0) return base;
  const isChanged = ({ channelId }: { channelId: string }) =>
    changed.some((delivery) => delivery.channelId === channelId);
  return {
    ...base,
    destinations: base.destinations.map((place) =>
      isChanged(place)
        ? (post.destinations.find((o) => o.channelId === place.channelId) ??
          place)
        : place,
    ),
    changedPlaces: [
      ...base.changedPlaces.filter((place) => !isChanged(place)),
      ...changed.map(({ channelId, contributors, reviews }) => ({
        ...{ channelId, contributors, reviews },
        contentHash: destinationFingerprint(post, channelId),
        approvedAt: reviews.at(-1)?.at ?? "",
      })),
    ],
  };
}

async function lastRow(db: PostTables, postId: string) {
  return db
    .selectFrom("approved")
    .select(["number", "version"])
    .where("post_id", "=", postId)
    .orderBy("number", "desc")
    .limit(1)
    .executeTakeFirst();
}

/** The version of the post that was approved last. */
export async function lastApproved(
  db: PostTables,
  postId: string,
  post: State,
): Promise<ApprovedVersion | undefined> {
  const row = await lastRow(db, postId);
  const last = row && (JSON.parse(row.version) as ApprovedVersion);
  return approvedWith(post, last);
}

/**
 * Keeps the version that is approved with these states of the post, one after
 * the other. Hold the post's lock. Says whether there was anything new to keep.
 */
export async function keepApproved(
  db: PostTables,
  postId: string,
  states: readonly State[],
): Promise<boolean> {
  // Any other state has nothing new that is approved.
  const approved = states.filter(
    ({ status, publishingStartedAt }) =>
      status === "APPROVED" || publishingStartedAt !== null,
  );
  if (approved.length === 0) return false;
  const row = await lastRow(db, postId);
  let number = row?.number ?? 0;
  const first = number;
  let kept = row?.version;
  for (const state of approved) {
    const last = kept && (JSON.parse(kept) as ApprovedVersion);
    const next = approvedWith(state, last || undefined);
    if (!next) continue;
    // The store gives the fields back in an order of its own.
    const version = canonicalJson(next);
    if (version === kept) continue;
    kept = version;
    number += 1;
    await db
      .insertInto("approved")
      .values({
        post_id: postId,
        number,
        content_hash:
          next.changedPlaces.at(-1)?.contentHash ?? next.contentHash,
        approved_at: next.changedPlaces.at(-1)?.approvedAt ?? next.approvedAt,
        version,
      })
      .execute();
  }
  return number > first;
}
