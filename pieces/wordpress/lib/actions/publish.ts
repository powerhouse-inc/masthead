import { IMAGE } from "../../../../integrations/wordpress/limits.js";
import type { PublishInput } from "../../../../integrations/types.js";
import { afterPosting, Unclear } from "../../../shared/errors.js";
import { checkAnswer, httpsUrl } from "../../../shared/http.js";
import { coverOf, fetchMedia } from "../../../shared/media.js";
import { publishAction } from "../../../shared/publish.js";
import { connect, type Connection, WORDPRESS } from "../api.js";
import { wordpressAuth } from "../auth.js";
import { tagIds } from "../tags.js";

const escapeHtml = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

/**
 * The text as one HTML block, so WordPress adds no line breaks of its own, and
 * with `[` written so that no word in it runs a shortcode.
 */
function contentOf({ html, canonicalUrl }: PublishInput, line: boolean) {
  let content = html;
  if (line && canonicalUrl) {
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

export const wordpressPublishAction = publishAction({
  auth: wordpressAuth,
  // Loading 60, uploading 90, posting 45 and each tag up to 20 seconds.
  timeoutSeconds: 600,
  async publish({ auth, input }) {
    const cover = coverOf(input.media);
    const file = cover && (await fetchMedia(cover, IMAGE));
    const api = await connect(auth.props);
    const featured = file && (await upload(api, file, cover.alt));
    const tags = await tagIds(api, input.tags);

    // The one request that puts the post online. WordPress knows no
    // idempotency key, and gives a repeated slug a number.
    const answer = await api("POST", {
      route: "wp/v2/posts",
      json: {
        title: input.title,
        content: contentOf(input, auth.props.firstPublishedLine !== false),
        ...(input.excerpt && { excerpt: input.excerpt }),
        status: "publish",
        ...(tags.length > 0 && { tags }),
        ...(featured && { featured_media: featured }),
      },
      timeoutMs: 45_000,
    });
    checkAnswer(answer, WORDPRESS);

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
