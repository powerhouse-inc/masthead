import { IMAGE } from "../../../../integrations/wordpress/limits.js";
import type { PublishInput } from "../../../../integrations/types.js";
import { afterPosting, isCertain, Unclear } from "../../../shared/errors.js";
import { escapeHtml } from "../../../shared/html.js";
import { type Answer, checkAnswer, httpsUrl } from "../../../shared/http.js";
import { markOf } from "../../../shared/mark.js";
import { coverOf, fetchMedia } from "../../../shared/media.js";
import { type Found, publishAction } from "../../../shared/publish.js";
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
  return `<!-- wp:html -->\n${markOf(input.deliveryId)}\n${content.replaceAll("[", "&#91;")}\n<!-- /wp:html -->`;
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

/**
 * An answer to somebody who asks for more than published posts. WordPress
 * checks that before the sign-in, so a wrong password is a 400 with the 401
 * inside.
 */
function unwrapped(answer: Answer): Answer {
  const inner = (
    answer.json as {
      data?: { details?: { status?: { data?: { status?: unknown } } } };
    } | null
  )?.data?.details?.status;
  const status = inner?.data?.status;
  return answer.status === 400 && typeof status === "number"
    ? { ...answer, status, json: inner }
    : answer;
}

interface Post {
  id?: unknown;
  status?: unknown;
  /** What readers must enter. */
  password?: unknown;
  link?: unknown;
  content?: { raw?: unknown };
}

/** Posts of this site, whatever state they are in, with their text as saved. */
async function postsOf(
  api: Connection,
  query: Record<string, string>,
): Promise<Post[]> {
  const answer = await api("GET", {
    route: "wp/v2/posts",
    query: {
      status: "publish,future,draft,pending,private",
      context: "edit",
      ...query,
    },
  });
  checkAnswer(unwrapped(answer), WORDPRESS);
  if (!Array.isArray(answer.json)) {
    throw new Unclear("WordPress can't say whether this was posted already.");
  }
  return answer.json as Post[];
}

/**
 * The post of an earlier try, which its mark finds. A post that isn't public is
 * there all the same, so no second one is made.
 */
async function postedAlready(
  api: Connection,
  { deliveryId, repeat }: PublishInput,
) {
  const mark = markOf(deliveryId);
  const isMine = ({ content }: Post) =>
    typeof content?.raw === "string" && content.raw.includes(mark);
  // Somebody may have copied the article, with its mark.
  const oldestOf = (posts: Post[]) =>
    posts
      .filter(isMine)
      .sort((a, b) => Number(a.id) - Number(b.id))
      .at(0);
  const search = mark.slice("<!-- ".length, -" -->".length);
  const found = await postsOf(api, { orderby: "id", order: "asc", search });
  let post = oldestOf(found);
  if (!post) {
    // Some sites search titles only, so the newest posts are read as well. A
    // first try can go without them: it has no earlier one to find.
    const newest = await postsOf(api, {
      orderby: "id",
      per_page: "50",
      _fields: "id,status,password,link,content.raw",
    }).catch((error: unknown) => {
      if (repeat) throw error;
      return [];
    });
    post = oldestOf(newest);
  }
  if (!post) return undefined;
  if (post.status !== "publish") {
    throw new Unclear(
      "WordPress has this post already, but hasn't published it. Look at your site's list of posts.",
    );
  }
  if (post.password) {
    throw new Unclear(
      "WordPress has this post already, but not for everybody to read. Look at your site's list of posts.",
    );
  }
  return { id: String(post.id), url: httpsUrl(post.link) };
}

export const wordpressPublishAction = publishAction({
  auth: wordpressAuth,
  // Loading 60, uploading 90, posting 45 and each tag up to 20 seconds.
  timeoutSeconds: 600,
  async lookUp({ auth, input }): Promise<Found<never, Connection>> {
    const api = await connect(auth.props);
    const there = await postedAlready(api, input);
    return there ? { published: there } : { session: api };
  },
  async publish({ auth, input, session }) {
    const cover = coverOf(input.media);
    const file = cover && (await fetchMedia(cover, IMAGE));
    const api = session ?? (await connect(auth.props));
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
