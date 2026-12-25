import {
  ALT_LENGTH,
  DESCRIPTION_LENGTH,
  IMAGE,
  MAX_IMAGES,
  TITLE_LENGTH,
  VIDEO,
} from "../../../../integrations/linkedin/limits.js";
import type { PublishInput } from "../../../../integrations/types.js";
import { shorten } from "../../../../lib/text.js";
import { afterPosting, PostRefused, Unclear } from "../../../shared/errors.js";
import { fetchMedia } from "../../../shared/media.js";
import { publishAction } from "../../../shared/publish.js";
import { call, memberOf } from "../api.js";
import { linkedinAuth } from "../auth.js";
import { littleText } from "../little-text.js";
import { uploadImage, uploadVideo } from "../upload.js";

const shortened = (text: string, max: number) =>
  shorten(text.trim(), max, ({ length }) => length);

/**
 * What stands below the text: files, or a card for the link. LinkedIn doesn't
 * look at a link itself, so the card has only what is given here.
 */
function contentOf(
  { link, title, excerpt, media }: PublishInput,
  urns: readonly string[],
) {
  const files = urns.map((id, index) => ({ id, altText: media[index].alt }));
  if (files.length > 1) return { multiImage: { images: files } };
  const file = files.at(0);
  if (!link || media[0]?.kind === "VIDEO") return file && { media: file };
  const description = shortened(excerpt, DESCRIPTION_LENGTH);
  const heading = shortened(title, TITLE_LENGTH);
  return {
    article: {
      source: link,
      // "…" alone is what is left of a title that is one long link.
      title: heading && heading !== "…" ? heading : new URL(link).hostname,
      ...(description && { description }),
      ...(file && { thumbnail: file.id, thumbnailAltText: file.altText }),
    },
  };
}

/** Of a post, in the answer's header. */
const POST_ID = /^urn:li:(?:share|ugcPost):\d+$/;

export const linkedinPublishAction = publishAction({
  auth: linkedinAuth,
  // Loading 60, the profile 10, uploading 290, processing 190, posting 45.
  timeoutSeconds: 660,
  async publish({ auth, input }) {
    const { media, text } = input;
    const hasVideo = media.some(({ kind }) => kind === "VIDEO");
    if (media.length > (hasVideo ? 1 : MAX_IMAGES)) {
      throw new PostRefused(
        `LinkedIn takes one video or up to ${MAX_IMAGES} images. Nothing was posted. Remove the other files.`,
      );
    }
    const long = media.find(({ alt }) => alt.length > ALT_LENGTH);
    if (long) {
      throw new PostRefused(
        `A description has ${long.alt.length} characters, and LinkedIn takes ${ALT_LENGTH}. Nothing was posted. Shorten it.`,
      );
    }
    const files = await Promise.all(
      media.map((item) =>
        fetchMedia(item, item.kind === "IMAGE" ? IMAGE : VIDEO),
      ),
    );
    const token = auth.access_token;
    const { urn: author } = await memberOf(token);
    const upload = hasVideo ? uploadVideo : uploadImage;
    const uploaded = await Promise.all(
      files.map((file) => upload(token, author, file)),
    );

    // The one request that puts the post online. LinkedIn knows no key for a
    // repeated request; it only refuses the same content for ten minutes.
    const answer = await call(token, {
      method: "POST",
      path: "/rest/posts",
      json: {
        author,
        commentary: littleText(text),
        visibility: "PUBLIC",
        distribution: {
          feedDistribution: "MAIN_FEED",
          targetEntities: [],
          thirdPartyDistributionChannels: [],
        },
        content: contentOf(
          input,
          uploaded.map(({ urn }) => urn),
        ),
        lifecycleState: "PUBLISHED",
        isReshareDisabledByAuthor: false,
      },
      timeoutMs: 45_000,
    });

    return afterPosting(() => {
      const id = answer.headers["x-restli-id"];
      if (typeof id !== "string" || !POST_ID.test(id)) {
        throw new Unclear(
          "LinkedIn took the post, but its answer doesn't say where it is.",
        );
      }
      // This form of the address is on the page of the Posts interface.
      const url = `https://www.linkedin.com/feed/update/${id}/`;
      if (!uploaded.every(({ isReady }) => isReady)) {
        throw new Unclear(
          `LinkedIn took the post and is still processing the video. Masthead can't see whether that works. Look at ${url} in a few minutes.`,
        );
      }
      return { id, url };
    });
  },
});
