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
  { text, mediaId }: Choice,
) => ({
  text: text ?? post.body,
  mediaId: mediaId ?? post.coverId ?? null,
});

/** JSON keeps the parts apart, and escapes what UTF-8 can't write. */
const hashOf = (parts: unknown[]) =>
  bytesToHex(sha256(utf8ToBytes(JSON.stringify(parts))));

/** All that is known of an image or video. Its id never goes out. */
const mediaParts = (media: Media) => [
  media.ref,
  media.kind,
  media.alt,
  media.width ?? null,
  media.height ?? null,
  media.seconds ?? null,
  media.aiGenerated,
];

function usedMedia({ media }: Publishable, id: string | null | undefined) {
  const used = media.find((candidate) => candidate.id === id);
  return used === undefined ? null : mediaParts(used);
}

/** What all places share. The first tags count for more, so order matters. */
const sharedParts = (post: Publishable) => [
  post.title,
  post.slug ?? null,
  post.excerpt,
  post.body,
  post.tags,
  usedMedia(post, post.coverId),
];

/**
 * What one place gets. Its delay is left out on purpose: a changed delay needs
 * no new approval, since it changes when the text goes out and not the text.
 */
function placeParts(post: Publishable, destination: Destination) {
  const { text, mediaId } = textAndMedia(post, destination);
  const { channelId, role } = destination;
  return [channelId, role, text, usedMedia(post, mediaId)];
}

/** By code unit, which is the same on every device. */
const byChannel = (one: Destination, other: Destination) =>
  one.channelId < other.channelId ? -1 : 1;

/**
 * The hash of everything that would be published. The brief, comments, the
 * schedule, people and the order of the places don't count.
 *
 * It covers all of the post's media, also those that nothing uses yet. An
 * approval is credited to everyone whose work was in the post, and the next
 * change may use such an image. Left out, one that was slipped in before the
 * approval would count as approved by somebody who never saw it.
 */
export const fingerprint = (post: Publishable): string =>
  hashOf([
    ...sharedParts(post),
    post.media.map(mediaParts),
    post.destinations
      .toSorted(byChannel)
      .map((destination) => placeParts(post, destination)),
  ]);

/** The hash of everything that one channel gets. */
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
  return hashOf([...sharedParts(post), placeParts(post, destination)]);
}
