import { IMAGE } from "../../../../integrations/wordpress/limits.js";
import type { PublishInput } from "../../../../integrations/types.js";
import { afterPosting, isCertain, Unclear } from "../../../shared/errors.js";
import { escapeHtml } from "../../../shared/html.js";
import { checkAnswer, httpsUrl } from "../../../shared/http.js";
import { coverOf, fetchMedia } from "../../../shared/media.js";
import { publishAction } from "../../../shared/publish.js";
import { connect, type Connection, WORDPRESS } from "../api.js";
import { wordpressAuth } from "../auth.js";
import { tagIds } from "../tags.js";

/**
 * The text as one HTML block, so WordPress adds no line breaks of its own, and
 * with `[` written so that no word in it runs a shortcode.
 */
function contentOf(input: PublishInput, line: boolean) {
  const { role, html, canonicalUrl } = input;
  let content = html;
  // A main post is the original itself.
  if (line && role !== "MAIN" && canonicalUrl) {
    const address = escapeHtml(canonicalUrl);
    content += `\n<p>First published at <a href="${address}">${address}</a></p>`;
  }
  return `<!-- wp:html -->\n${content.replaceAll("[", "&#91;")}\n<!-- /wp:html -->`;
}

async function upload(api: Connection, file: File, alt: string) {
  const form = new FormData();
  form.set("file", file);
  form.set("alt_text", alt);
  const answer = await api("POST", {
    route: "wp/v2/media",
    form,
    timeoutMs: 90_000,
  });
  checkAnswer(answer, WORDPRESS);
  const id = (answer.json as { id?: unknown } | null)?.id;
  if (typeof id !== "number") {
    throw new Unclear("WordPress's answer to the upload can't be read.");
  }
  return id;
}

/**
 * Takes the picture of a refused post off the site again. Whether that works
 * changes nothing about the refusal.
 */
async function remove(api: Connection, media: number): Promise<void> {
  try {
    await api("DELETE", {
      route: `wp/v2/media/${media}`,
      query: { force: "true" },
    });
  } catch {
    // It stays in the media library.
  }
}

export const wordpressPublishAction = publishAction({
  auth: wordpressAuth,
  // Loading 60, uploading 90, posting 45 and each tag up to 20 seconds.
  timeoutSeconds: 600,
  async publish({ auth, input }) {
    const cover = coverOf(input.media);
    const file = cover && (await fetchMedia(cover, IMAGE));
    const api = await connect(auth.props);
    const featured = file && (await upload(api, file, cover.alt));
    const send = async () => {
      const tags = await tagIds(api, input.tags);

      // The one request that puts the post online. WordPress knows no
      // idempotency key, and gives a repeated slug a number.
      const answer = await api("POST", {
        route: "wp/v2/posts",
        json: {
          // WordPress reads both as HTML.
          title: escapeHtml(input.title),
          content: contentOf(input, auth.props.firstPublishedLine !== false),
          ...(input.excerpt && { excerpt: escapeHtml(input.excerpt) }),
          status: "publish",
          ...(tags.length > 0 && { tags }),
          ...(featured && { featured_media: featured }),
        },
        timeoutMs: 45_000,
      });
      checkAnswer(answer, WORDPRESS);
      return answer;
    };
    const answer = await send().catch(async (error: unknown) => {
      // Only when it is certain that no post uses the picture.
      if (featured && isCertain(error)) await remove(api, featured);
      throw error;
    });

    return afterPosting(() => {
      const post = answer.json as {
        id?: unknown;
        status?: unknown;
        link?: unknown;
      } | null;
      if (typeof post?.id !== "number") {
        throw new Unclear(
          "WordPress took the post, but its answer can't be read.",
        );
      }
      if (post.status !== "publish") {
        throw new Unclear(
          "WordPress saved the post but didn't publish it. Look at your site's list of posts.",
        );
      }
      return { id: String(post.id), url: httpsUrl(post.link) };
    });
  },
});
