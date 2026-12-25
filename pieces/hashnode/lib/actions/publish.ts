import {
  bytesOf,
  IMAGE,
  MAX_TAGS,
  MAX_TEXT_BYTES,
} from "../../../../integrations/hashnode/limits.js";
import { afterPosting, PostRefused, Unclear } from "../../../shared/errors.js";
import { httpsUrl } from "../../../shared/http.js";
import { coverOf, fetchMedia } from "../../../shared/media.js";
import { publishAction } from "../../../shared/publish.js";
import { graphql } from "../api.js";
import { hashnodeAuth } from "../auth.js";
import { blogOf } from "../blog.js";
import { uploadCover } from "../cover.js";

/** Hashnode names a tag by its slug, and creates those it doesn't know. */
function tagsOf(tags: string[]) {
  const bySlug = new Map<string, string>();
  for (const tag of tags) {
    const slug = tag
      .normalize("NFC")
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, "-")
      .replace(/^-+|-+$/g, "");
    if (slug && !bySlug.has(slug)) bySlug.set(slug, tag.trim());
  }
  return [...bySlug].slice(0, MAX_TAGS).map(([slug, name]) => ({ slug, name }));
}

export const hashnodePublishAction = publishAction({
  auth: hashnodeAuth,
  // Loading 60, uploading 114 and posting 45 seconds.
  timeoutSeconds: 300,
  async publish({ auth, input }) {
    const cover = coverOf(input.media);
    if (bytesOf(input.markdown) > MAX_TEXT_BYTES) {
      throw new PostRefused(
        "The text is too long for Hashnode, which takes about 90,000 characters. Shorten it. Nothing was posted.",
      );
    }
    const file = cover && (await fetchMedia(cover, IMAGE));
    const blog = await blogOf(auth.props);
    const coverImage = file && (await uploadCover(auth.props, file));
    const tags = tagsOf(input.tags);

    // The one request that puts the post online. Hashnode documents no key
    // for a repeated request, and no refusal of a slug that is taken.
    const data = await graphql(
      auth.props,
      "mutation ($input: PublishPostInput!) { publishPost(input: $input) { post { id url } } }",
      {
        input: {
          publicationId: blog.id,
          title: input.title,
          contentMarkdown: input.markdown,
          ...(input.excerpt && { subtitle: input.excerpt }),
          ...(tags.length > 0 && { tags }),
          ...(input.canonicalUrl && {
            originalArticleURL: input.canonicalUrl,
          }),
          ...(coverImage && { coverImage }),
        },
      },
      45_000,
    );

    return afterPosting(() => {
      const post = (
        data.publishPost as {
          post?: { id?: unknown; url?: unknown };
        } | null
      )?.post;
      if (typeof post?.id !== "string") {
        throw new Unclear(
          "Hashnode took the post, but its answer can't be read.",
        );
      }
      return { id: post.id, url: httpsUrl(post.url) };
    });
  },
});
