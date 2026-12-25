import type { PublishInput } from "../../../../integrations/types.js";
import { MAX_TAGS } from "../../../../integrations/dev/limits.js";
import { afterPosting, PostRefused, Unclear } from "../../../shared/errors.js";
import { checkAnswer, httpsUrl, request } from "../../../shared/http.js";
import { coverOf } from "../../../shared/media.js";
import { publishAction } from "../../../shared/publish.js";
import { DEV, DEV_API, headersOf } from "../api.js";
import { devAuth } from "../auth.js";

/** A tag of DEV is one word of letters and digits, at most 30. */
function tagsOf(tags: string[]): string[] {
  const words = tags.map((tag) =>
    tag
      .normalize("NFC")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]/gu, "")
      .slice(0, 30),
  );
  return [...new Set(words.filter(Boolean))].slice(0, MAX_TAGS);
}

/** DEV keeps the address and loads the image from there, so it must be public. */
function coverAddress(media: PublishInput["media"]): string | undefined {
  const cover = coverOf(media);
  if (!cover) return undefined;
  if (httpsUrl(cover.url) === null) {
    throw new PostRefused(
      "DEV loads the cover from Masthead, so Masthead needs a public address that starts with https://. Nothing was posted. Set one, or remove the cover.",
    );
  }
  return cover.url;
}

/** What DEV's parser of front matter matches. */
const SETTINGS = /^\s*---[\s\S]*?---[^\S\n]*(?:\n|$)/;

/**
 * DEV reads a block between `---` at the start as settings, which could keep
 * the article a draft. `***` draws the same line.
 */
const bodyOf = (markdown: string) =>
  SETTINGS.test(markdown) ? markdown.replace(/-{3,}/, "***") : markdown;

export const devPublishAction = publishAction({
  auth: devAuth,
  async publish({ auth, input }) {
    const cover = coverAddress(input.media);
    const tags = tagsOf(input.tags);

    // The one request that puts the article online.
    const answer = await request({
      method: "POST",
      url: `${DEV_API.address}/api/articles`,
      headers: headersOf(auth.props),
      json: {
        article: {
          title: input.title,
          body_markdown: bodyOf(input.markdown),
          published: true,
          // A list: DEV's code drops the string its documentation shows.
          ...(tags.length > 0 && { tags }),
          ...(input.excerpt && { description: input.excerpt }),
          ...(input.canonicalUrl && { canonical_url: input.canonicalUrl }),
          ...(cover && { main_image: cover }),
        },
      },
    });
    checkAnswer(answer, DEV);

    return afterPosting(() => {
      const article = answer.json as { id?: unknown; url?: unknown } | null;
      if (typeof article?.id !== "number") {
        throw new Unclear(
          "DEV took the article, but its answer can't be read.",
        );
      }
      return { id: String(article.id), url: httpsUrl(article.url) };
    });
  },
});
