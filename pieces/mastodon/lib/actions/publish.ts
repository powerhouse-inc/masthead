import { IMAGE, VIDEO } from "../../../../integrations/mastodon/limits.js";
import { afterPosting, Unclear } from "../../../shared/errors.js";
import { checkAnswer, httpsUrl, request } from "../../../shared/http.js";
import { fetchMedia } from "../../../shared/media.js";
import { publishAction } from "../../../shared/publish.js";
import { access, MASTODON } from "../api.js";
import { mastodonAuth } from "../auth.js";
import { upload } from "../upload.js";

export const mastodonPublishAction = publishAction({
  auth: mastodonAuth,
  // Loading 60, uploading 120, processing 190 and posting 45 seconds.
  timeoutSeconds: 420,
  async publish({ auth, input }) {
    const account = access(auth.props);
    const files = await Promise.all(
      input.media.map((item) =>
        fetchMedia(item, item.kind === "IMAGE" ? IMAGE : VIDEO),
      ),
    );
    const mediaIds = await Promise.all(
      files.map((file, index) => upload(account, file, input.media[index].alt)),
    );

    // The one request that puts the post online.
    const answer = await request({
      method: "POST",
      url: `${account.server}/api/v1/statuses`,
      headers: {
        ...account.headers,
        // For an hour, Mastodon answers a repeated key with the first post.
        "Idempotency-Key": input.deliveryId,
      },
      json: {
        status: input.text,
        media_ids: mediaIds,
        visibility: auth.props.visibility ?? "public",
      },
      timeoutMs: 45_000,
    });
    checkAnswer(answer, MASTODON);

    return afterPosting(() => {
      const post = answer.json as { id?: unknown; url?: unknown } | null;
      if (typeof post?.id !== "string") {
        throw new Unclear(
          "Mastodon took the post, but its answer can't be read.",
        );
      }
      return { id: post.id, url: httpsUrl(post.url) };
    });
  },
});
