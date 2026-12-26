/** What a row says of a post or a publication. */
import type { DocumentOf, PHDocument } from "document-model";
import type { Insertable } from "kysely";
import type { Post } from "../../document-models/post/index.js";
import type { Publication } from "../../document-models/publication/index.js";
import { pointsToMain } from "../../document-models/shared/checks.js";
import type { PostsTable, PublicationsTable } from "./schema.js";

type PostDocument = DocumentOf<typeof Post>;
type PostState = PostDocument["state"]["global"];

const MINUTE = 60_000;
/** How long a teaser waits for a link before a person is asked. */
const LINK_DEADLINE = 24 * 60 * MINUTE;
/** A main place in one of these gives no link unless a person does something. */
const STUCK = ["NEEDS_ACTION", "NEEDS_APPROVAL", "UNCLEAR", "FAILED"];

/**
 * A time in the one form that is stored, so that text order is time order. A
 * `Date` that isn't one gives null.
 */
export function asStored(time: string | Date | null | undefined) {
  const date = new Date(time ?? Number.NaN);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** Postgres takes no text with a zero in it, and the models allow one. */
export function text<T extends string | null | undefined>(value: T): T {
  // Null stays null, to compare with what is stored.
  return (
    typeof value === "string" ? value.replaceAll("\u0000", "") : value
  ) as T;
}

/**
 * When the scheduler has to look at a post again: at an approved one for its
 * slot, and at one that is going out for the next delivery that doesn't wait
 * for a person. A hint only: `releasable` decides what may be sent.
 */
export function nextLook(post: PostState): string | null {
  if (post.status === "APPROVED") return asStored(post.schedule?.slotAt);
  if (post.status !== "PUBLISHING") return null;

  const to = new Map(post.destinations.map((one) => [one.channelId, one]));
  const main = post.destinations.find(({ role }) => role === "MAIN");
  const sent = post.deliveries.find(
    ({ channelId }) => channelId === main?.channelId,
  );
  const withdrawn = post.offBlogAt !== null && main?.channelId === "blog";
  const start = Date.parse(post.publishingStartedAt ?? "");

  const times = post.deliveries.flatMap((delivery) => {
    // It may have gone out, or not: the engine has to be asked.
    if (delivery.status === "SENDING") return [Date.parse(delivery.at)];
    const destination = to.get(delivery.channelId);
    const { status, approved } = delivery;
    if (status !== "QUEUED" && status !== "WAITING") return [];
    if (!destination || !approved) return [];
    const { role, delayMinutes } = destination;
    const delay = delayMinutes * MINUTE;
    // It has nothing to point to any more, and somebody has to end it.
    if (pointsToMain(role) && withdrawn) return [Date.parse(delivery.at)];
    // A teaser, and a copy that names the main post, go after its link.
    if (role !== "TEASER" && status !== "WAITING") return [start + delay];
    if (!sent) return [];
    // No link will come. A copy may go without one.
    if (role === "COPY" && sent.status === "SKIPPED") return [start + delay];
    if (sent.status === "SENT" && sent.url) {
      return [Date.parse(sent.at) + delay];
    }
    return sent.status === "SENT" || STUCK.includes(sent.status)
      ? [Date.parse(sent.at) + LINK_DEADLINE]
      : [];
  });
  const first = Math.min(...times.filter((time) => !Number.isNaN(time)));
  return Number.isFinite(first) ? new Date(first).toISOString() : null;
}

const updatedAt = ({ header }: PHDocument) =>
  asStored(header.lastModifiedAtUtcIso) ?? new Date(0).toISOString();

/** Undefined for a post that isn't set up. */
export function postRow(
  document: PostDocument,
): Insertable<PostsTable> | undefined {
  const post = document.state.global;
  const { publicationId, driveId } = post;
  if (!publicationId || !driveId) return undefined;
  const next = nextLook(post);
  return {
    id: document.header.id,
    publication_id: text(publicationId),
    drive_id: driveId,
    status: post.status,
    schedule_at: asStored(post.schedule?.slotAt),
    slot_id: text(post.schedule?.slotId) ?? null,
    slug: text(post.slug),
    title: text(post.title),
    author_id: text(post.author?.id) ?? null,
    content_revision: post.contentRevision,
    has_open_deliveries: post.status === "PUBLISHING" && next !== null,
    next_look_at: next,
    updated_at: updatedAt(document),
  };
}

export function publicationRow(
  document: DocumentOf<typeof Publication>,
): Insertable<PublicationsTable> | undefined {
  const { driveId, slug, name } = document.state.global;
  if (!driveId) return undefined;
  return {
    id: document.header.id,
    drive_id: driveId,
    slug: text(slug),
    name: text(name),
    updated_at: updatedAt(document),
  };
}
