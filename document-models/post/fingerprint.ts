/**
 * A hash of all that would be published, so that an approval can name the exact
 * text it is about. The reducers, the API and the browser app all use this
 * file, so it imports nothing that needs a server or React.
 *
 * Signed approvals hold these hashes. Any change to what goes into one makes
 * the approvals in existing documents stop counting, so it needs a new version
 * of the document model.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";

interface Media {
  id: string;
  ref: string;
  kind: string;
  mimeType: string;
  bytes: number;
  alt: string;
  width?: number | null;
  height?: number | null;
  seconds?: number | null;
  aiGenerated: boolean;
}

/** A place's own text and media. Null where it uses the post's. */
interface Choice {
  text?: string | null;
  mediaId?: string | null;
  /** Goes without media, also if the post has a cover. */
  withoutMedia?: boolean | null;
}

interface Destination extends Choice {
  channelId: string;
  role: string;
}

/** The parts of a post that get published. */
export interface Publishable {
  title: string;
  slug?: string | null;
  excerpt: string;
  body: string;
  tags: readonly string[];
  media: readonly Media[];
  coverId?: string | null;
  destinations: readonly Destination[];
}

/** The destination's own text and media, or the post's where it has none. */
export const textAndMedia = (
  post: Pick<Publishable, "body" | "coverId">,
  { text, mediaId, withoutMedia }: Choice,
) => ({
  text: text ?? post.body,
  mediaId: withoutMedia ? null : (mediaId ?? post.coverId ?? null),
});

/** JSON keeps the parts apart, and escapes what UTF-8 can't write. */
const hashOf = (parts: unknown[]) =>
  bytesToHex(sha256(utf8ToBytes(JSON.stringify(parts))));

/** What the post itself says. Some places use only the first tags. */
const ownParts = (post: Publishable) => [
  post.title,
  post.slug ?? null,
  post.excerpt,
  post.body,
  post.tags,
];

/** All that is known of an image or video, but its id. */
const mediaParts = (media: Media) => [
  media.ref,
  media.kind,
  media.mimeType,
  media.bytes,
  media.alt,
  media.width ?? null,
  media.height ?? null,
  media.seconds ?? null,
  media.aiGenerated,
];

/** By code unit, which is the same on every device. */
const byChannel = (one: Destination, other: Destination) =>
  one.channelId < other.channelId ? -1 : 1;

/**
 * The hash of the whole text: all that would be published, and how the post is
 * put together. The brief, comments, the schedule, people and the order of the
 * places don't count.
 *
 * An approval is credited to everyone whose work was in the post, and that
 * credit outlasts later changes by others. So the hash also names what those
 * changes build on. Else an action with an older date could exchange it, and
 * they would mean something that nobody saw:
 * - all media, also those that nothing uses yet, and their ids, by which
 *   signed actions name them;
 * - whether a place has a text and media of its own, or follows the post's.
 *
 * A place's delay is left out on purpose: a changed delay needs no new
 * approval, since it changes when the text goes out and not the text.
 */
export const fingerprint = (post: Publishable): string =>
  hashOf([
    ...ownParts(post),
    post.coverId ?? null,
    post.media.map((media) => [media.id, ...mediaParts(media)]),
    post.destinations
      .toSorted(byChannel)
      .map(({ channelId, role, text, mediaId, withoutMedia }) => [
        channelId,
        role,
        text ?? null,
        mediaId ?? null,
        // Named only where it is chosen, so other hashes stay as they were.
        ...(withoutMedia ? [true] : []),
      ]),
  ]);

/**
 * The hash of everything that one place gets, wherever it comes from. The delay
 * is left out here, too. Ids aren't needed: nothing but the text and media of
 * refused places can change while a post is publishing.
 */
export function destinationFingerprint(
  post: Publishable,
  channelId: string,
): string {
  const destination = post.destinations.find(
    (candidate) => candidate.channelId === channelId,
  );
  if (destination === undefined) {
    throw new Error(`The post doesn't go to ${channelId}.`);
  }
  const { text, mediaId } = textAndMedia(post, destination);
  const mediaOf = (id: string | null | undefined) => {
    const used = post.media.find((candidate) => candidate.id === id);
    return used === undefined ? null : mediaParts(used);
  };
  return hashOf([
    ...ownParts(post),
    mediaOf(post.coverId),
    [channelId, destination.role, text, mediaOf(mediaId)],
  ]);
}
