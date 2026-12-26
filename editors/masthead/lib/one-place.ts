/**
 * What one place of a post gets beside its text. After it was refused there,
 * somebody approves only that place, and nothing else of the post is in sight.
 */
import { textAndMedia } from "../../../document-models/post/fingerprint.js";
import { blackVersion } from "./approved.js";
import type { OutsideImage, PostDoc, PostState } from "./newsroom.js";
import { outsideIn } from "./outside.js";
import type { Room } from "./room.js";

type File = PostState["media"][number];

export interface OnePlace {
  /** The image or video that goes there, or null. */
  file: File | null;
  /** What is new about it, in words, or null if it is the one approved. */
  news: string | null;
  /** Masthead's copies of the images that stand in its text. */
  outside: readonly OutsideImage[];
}

type Texts = Pick<PostState, "body" | "coverId" | "media" | "destinations">;

const fileAt = ({ destinations, ...post }: Texts, channelId: string) => {
  const place = destinations.find((one) => one.channelId === channelId);
  if (!place) return null;
  const { mediaId } = textAndMedia(post, place);
  return post.media.find(({ id }) => id === mediaId) ?? null;
};

const nounOf = ({ kind }: File) => (kind === "IMAGE" ? "image" : "video");
const anOf = (file: File) => (file.kind === "IMAGE" ? "an image" : "a video");

function newsOf(file: File | null, old: File | null): string | null {
  if (file === null) return old && `Without ${anOf(old)} now`;
  if (old && old.id === file.id && old.ref === file.ref) return null;
  const alt = file.alt.trim();
  const about = alt === "" ? "without a description" : `“${alt}”`;
  const by = file.aiGenerated ? ", made with AI" : "";
  const isOther = old !== null && old.kind === file.kind;
  const what = isOther ? `Another ${nounOf(file)}` : `With ${anOf(file)}`;
  return `${what} now: ${about}${by}`;
}

export function onePlaceOf(
  post: PostDoc,
  channelId: string,
  room: Room,
): OnePlace {
  const { state, outside } = post;
  const version = blackVersion(post, room.rules);
  const file = fileAt(state, channelId);
  const place = state.destinations.find((one) => one.channelId === channelId);
  // Only a long text shows the images that stand in it.
  const isLong = room.moduleOf(channelId)?.content.shape === "article";
  const shown =
    place && isLong && place.role !== "TEASER"
      ? outsideIn({ body: place.text ?? state.body, destinations: [] })
      : [];
  return {
    file,
    news: newsOf(file, version && fileAt(version, channelId)),
    outside: outside.filter(({ url }) => shown.some((one) => one.url === url)),
  };
}
