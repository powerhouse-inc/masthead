import {
  IMAGE,
  MAX_IMAGES,
  THUMBNAIL_BYTES,
  VIDEO,
} from "../../../../integrations/bluesky/limits.js";
import { extraTags } from "../../../../integrations/bluesky/tags.js";
import type { PublishInput } from "../../../../integrations/types.js";
import { afterPosting, PostRefused, Unclear } from "../../../shared/errors.js";
import { checkAnswer, request } from "../../../shared/http.js";
import { fetchMedia } from "../../../shared/media.js";
import { type Found, publishAction } from "../../../shared/publish.js";
import { BLUESKY, jsonOf, type Session, signIn } from "../api.js";
import { blueskyAuth } from "../auth.js";
import { facetsOf, recordKey } from "../record.js";
import { uploadBlob, uploadVideo } from "../upload.js";

const COLLECTION = "app.bsky.feed.post";

function checkMedia(media: PublishInput["media"]): void {
  const videos = media.filter(({ kind }) => kind === "VIDEO").length;
  if (videos > 0 && media.length > 1) {
    throw new PostRefused(
      "Bluesky takes one video or up to 4 images in a post, not both. Nothing was posted. Choose fewer files.",
    );
  }
  if (media.length > MAX_IMAGES) {
    throw new PostRefused(
      "Bluesky takes up to 4 images in a post. Nothing was posted. Choose fewer.",
    );
  }
}

/**
 * A teaser or copy shows a card of the main post, with its image as the
 * thumbnail if that is small enough. A video or several images can't go into a
 * card, so those are shown and the link stays in the text. A post of its own
 * shows its image, with alt text.
 */
const getsCard = ({ role, link, media }: PublishInput) =>
  (role === "TEASER" || role === "COPY") &&
  link !== undefined &&
  media.length <= 1 &&
  media.every(({ kind }) => kind === "IMAGE");

/** The shape, so that a client doesn't have to guess it. */
const shapeOf = ({ width, height }: PublishInput["media"][number]) =>
  [width, height].every((size) => Number.isInteger(size) && Number(size) > 0)
    ? { aspectRatio: { width, height } }
    : {};

async function embedOf(
  session: Session,
  input: PublishInput,
  files: File[],
): Promise<Record<string, unknown> | undefined> {
  const { media, link, deliveryId } = input;
  if (link !== undefined && getsCard(input)) {
    const thumb =
      files.length > 0 && files[0].size <= THUMBNAIL_BYTES
        ? await uploadBlob(session, files[0])
        : undefined;
    return {
      $type: "app.bsky.embed.external",
      external: {
        uri: link,
        title: input.title || (URL.parse(link)?.host ?? link),
        description: input.excerpt,
        ...(thumb ? { thumb } : {}),
      },
    };
  }
  if (media.length === 0) return undefined;
  if (media[0].kind === "VIDEO") {
    const name = `${recordKey(deliveryId)}.mp4`;
    return {
      $type: "app.bsky.embed.video",
      video: await uploadVideo(session, files[0], name),
      alt: media[0].alt,
      ...shapeOf(media[0]),
    };
  }
  const images = [];
  for (const [index, file] of files.entries()) {
    const image = await uploadBlob(session, file);
    images.push({ alt: media[index].alt, image, ...shapeOf(media[index]) });
  }
  return { $type: "app.bsky.embed.images", images };
}

/**
 * The post that an earlier request with this delivery id has made, if any.
 * A server says `RecordNotFound` if there is none.
 */
async function postedAlready({ server, did, headers }: Session, rkey: string) {
  const query = new URLSearchParams({
    repo: did,
    collection: COLLECTION,
    rkey,
  });
  const answer = await request({
    method: "GET",
    url: `${server}/xrpc/com.atproto.repo.getRecord?${query}`,
    headers,
    timeoutMs: 10_000,
  });
  if (jsonOf(answer)?.error === "RecordNotFound") return undefined;
  checkAnswer(answer, BLUESKY);
  const uri = jsonOf(answer)?.uri;
  if (typeof uri !== "string") {
    throw new Unclear("Bluesky can't say whether this was posted already.");
  }
  return uri;
}

/** https://bsky.app/profile/{handle}/post/{key}, as the app has it. */
const published = (uri: string, { handle }: Session, rkey: string) => ({
  id: uri,
  url: `https://bsky.app/profile/${handle}/post/${rkey}`,
});

export const blueskyPublishAction = publishAction({
  auth: blueskyAuth,
  // Signing in 45, loading 60, uploading 4 × 60 or 200, processing 190 and
  // posting 30 seconds.
  timeoutSeconds: 660,
  async lookUp({ auth, input }): Promise<Found<never, Session>> {
    const session = await signIn(auth.props);
    const rkey = recordKey(input.deliveryId);
    const uri = await postedAlready(session, rkey);
    return uri === undefined
      ? { session }
      : { published: published(uri, session, rkey) };
  },
  async publish({ auth, input, session: open }) {
    checkMedia(input.media);
    const files = await Promise.all(
      input.media.map((item) =>
        fetchMedia(item, item.kind === "IMAGE" ? IMAGE : VIDEO),
      ),
    );
    const session = open ?? (await signIn(auth.props));
    const rkey = recordKey(input.deliveryId);
    const embed = await embedOf(session, input, files);
    const facets = facetsOf(input.text);
    const tags = extraTags(input.tags, input.text);
    const langs = (auth.props.language ?? "")
      .split(",")
      .map((language) => language.trim())
      .filter(Boolean)
      .slice(0, 3);

    // The one request that puts the post online.
    const answer = await request({
      method: "POST",
      url: `${session.server}/xrpc/com.atproto.repo.createRecord`,
      headers: session.headers,
      json: {
        repo: session.did,
        collection: COLLECTION,
        // A repeated request can't make a second record with the same key.
        rkey,
        record: {
          $type: COLLECTION,
          text: input.text,
          createdAt: new Date().toISOString(),
          ...(facets.length > 0 ? { facets } : {}),
          ...(tags.length > 0 ? { tags } : {}),
          ...(langs.length > 0 ? { langs } : {}),
          ...(embed ? { embed } : {}),
        },
      },
      timeoutMs: 30_000,
    });
    checkAnswer(answer, BLUESKY);

    return afterPosting(() => {
      const uri = jsonOf(answer)?.uri;
      if (typeof uri !== "string") {
        throw new Unclear(
          "Bluesky took the post, but its answer can't be read.",
        );
      }
      return published(uri, session, rkey);
    });
  },
});
