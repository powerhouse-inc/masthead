import {
  ALT_LENGTH,
  IMAGE,
  LONG_LENGTH,
  MAX_IMAGES,
  MAX_LENGTH,
  VIDEO,
} from "../../../../integrations/x/limits.js";
import type { PublishInput } from "../../../../integrations/types.js";
import { countX } from "../../../../lib/text.js";
import {
  afterPosting,
  isCertain,
  PostRefused,
  Unclear,
} from "../../../shared/errors.js";
import { fetchMedia } from "../../../shared/media.js";
import { publishAction } from "../../../shared/publish.js";
import { call, userNameOf } from "../api.js";
import { xAuth } from "../auth.js";
import { upload } from "../upload.js";

/** Refuses what X wouldn't take, before anything is uploaded or paid for. */
function checkInput({ text, media }: PublishInput, takesLong: boolean) {
  const length = countX(text);
  const most = takesLong ? LONG_LENGTH : MAX_LENGTH;
  if (length > most) {
    const advice = takesLong
      ? ""
      : " If the account has X Premium, allow longer posts in the connection.";
    throw new PostRefused(
      `The text has ${length} characters, as X counts, and may have ${most}. Nothing was posted. Shorten it.${advice}`,
    );
  }
  const long = media.find(({ alt }) => alt.length > ALT_LENGTH);
  if (long) {
    throw new PostRefused(
      `A description has ${long.alt.length} characters, and X takes ${ALT_LENGTH}. Nothing was posted. Shorten it.`,
    );
  }
  const goesAlone = media.some(
    ({ kind, mimeType }) => kind === "VIDEO" || mimeType === "image/gif",
  );
  if (media.length > (goesAlone ? 1 : MAX_IMAGES)) {
    throw new PostRefused(
      `X takes one video, one GIF or up to ${MAX_IMAGES} images. Nothing was posted. Remove the other files.`,
    );
  }
}

export const xPublishAction = publishAction({
  auth: xAuth,
  // Loading 60, the name 10, uploading 300, processing 220, alt text 15,
  // posting 45.
  timeoutSeconds: 680,
  async publish({ auth, input }) {
    const { media, text, deliveryId } = input;
    const { longPosts } = (auth.props ?? {}) as { longPosts?: string };
    checkInput(input, longPosts === "yes");
    const files = await Promise.all(
      media.map((item) =>
        fetchMedia(item, item.kind === "IMAGE" ? IMAGE : VIDEO),
      ),
    );
    const token = auth.access_token;
    // Only for the post's address. If X says no, it would to the post as well;
    // if it just doesn't answer, the post can do without.
    const name = await userNameOf(token).catch((error: unknown) => {
      if (isCertain(error)) throw error;
      return undefined;
    });
    const mediaIds = await Promise.all(
      files.map((file, index) => upload(token, file, media[index].alt)),
    );

    // The one request that puts the post online.
    const answer = await call(token, {
      method: "POST",
      path: "/2/tweets",
      headers: {
        // X may answer a repeated key with the first post for a day, but
        // promises that only for apps it has enabled it for.
        "Idempotency-Key": deliveryId,
      },
      json: {
        text,
        ...(mediaIds.length > 0 && { media: { media_ids: mediaIds } }),
        ...(media.some(({ aiGenerated }) => aiGenerated) && {
          made_with_ai: true,
        }),
      },
      timeoutMs: 45_000,
    });

    return afterPosting(() => {
      const id = (answer.json as { data?: { id?: unknown } } | null)?.data?.id;
      if (typeof id !== "string" || !/^\d+$/.test(id)) {
        throw new Unclear("X took the post, but its answer can't be read.");
      }
      return { id, url: name ? `https://x.com/${name}/status/${id}` : null };
    });
  },
});
