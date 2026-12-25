import {
  IMAGE,
  MAX_ALT,
  MAX_EXCERPT,
  MAX_TITLE,
} from "../../../../integrations/ghost/limits.js";
import type { PublishInput } from "../../../../integrations/types.js";
import { afterPosting, PostRefused, Unclear } from "../../../shared/errors.js";
import { checkAnswer, httpsUrl } from "../../../shared/http.js";
import { markOf } from "../../../shared/mark.js";
import { countCodePoints } from "../../../../lib/text.js";
import { coverOf, fetchMedia } from "../../../shared/media.js";
import { type Found, publishAction } from "../../../shared/publish.js";
import { connect, GHOST } from "../api.js";
import { ghostAuth } from "../auth.js";

/** Ghost would refuse these, but only after the image is uploaded. */
function checkLengths({ title, excerpt, media }: PublishInput) {
  const limits: [string, string, number][] = [
    ["title", title, MAX_TITLE],
    ["summary", excerpt, MAX_EXCERPT],
    ["alt text", media[0]?.alt ?? "", MAX_ALT],
  ];
  for (const [name, value, most] of limits) {
    if (countCodePoints(value) > most) {
      throw new PostRefused(
        `Ghost takes a ${name} of up to ${most} characters. Shorten it. Nothing was posted.`,
      );
    }
  }
}

/** A name that starts with `#` would make a hidden tag. */
const tagsOf = (tags: string[]) =>
  [...new Set(tags.map((tag) => tag.trim().replace(/^#+/, "")))]
    .filter(Boolean)
    .map((name) => ({ name }));

async function upload(api: ReturnType<typeof connect>, file: File) {
  const form = new FormData();
  form.set("file", file);
  form.set("purpose", "image");
  const answer = await api("POST", "images/upload/", {
    form,
    timeoutMs: 90_000,
  });
  checkAnswer(answer, GHOST);
  const images = (answer.json as { images?: { url?: unknown }[] } | null)
    ?.images;
  const url = images?.[0]?.url;
  if (typeof url !== "string") {
    throw new Unclear("Ghost's answer to the upload can't be read.");
  }
  return url;
}

/**
 * Asks for the first post with this mark. Ghost's own "Duplicate" copies the
 * mark along.
 */
function lookFor(mark: string) {
  const words = mark.slice("<!-- ".length, -" -->".length);
  const filter = encodeURIComponent(`codeinjection_head:~'${words}'`);
  return `posts/?filter=${filter}&limit=1&order=created_at%20asc&fields=id,status,visibility,url,codeinjection_head`;
}

interface Post {
  id?: unknown;
  status?: unknown;
  visibility?: unknown;
  url?: unknown;
  codeinjection_head?: unknown;
}

/**
 * The post of an earlier try, which carries its mark in the page's head. A post
 * that not everybody can read is there all the same.
 */
async function postedAlready(api: ReturnType<typeof connect>, mark: string) {
  const answer = await api("GET", lookFor(mark));
  checkAnswer(answer, GHOST);
  const posts = (answer.json as { posts?: Post[] } | null)?.posts;
  const post = posts?.[0];
  const head = post?.codeinjection_head;
  // Any other post means that Ghost didn't look for the mark.
  const isMine = typeof head === "string" && head.includes(mark);
  if (!Array.isArray(posts) || (post && !isMine)) {
    throw new Unclear("Ghost can't say whether this was posted already.");
  }
  if (!post) return undefined;
  if (post.status !== "published" || post.visibility !== "public") {
    throw new Unclear(
      "Ghost has this post already, but not for everybody to read. Look at your site's list of posts.",
    );
  }
  return { id: String(post.id), url: httpsUrl(post.url) };
}

export const ghostPublishAction = publishAction({
  auth: ghostAuth,
  // Loading 60, uploading 90 and posting 45 seconds.
  timeoutSeconds: 240,
  async lookUp({
    auth,
    input,
  }): Promise<Found<never, ReturnType<typeof connect>>> {
    const api = connect(auth.props);
    const there = await postedAlready(api, markOf(input.deliveryId));
    return there ? { published: there } : { session: api };
  },
  async publish({ auth, input, session }) {
    const api = session ?? connect(auth.props);
    const cover = coverOf(input.media);
    checkLengths(input);
    const file = cover && (await fetchMedia(cover, IMAGE));
    const image = file && (await upload(api, file));
    const tags = tagsOf(input.tags);

    // The one request that puts the post online. No newsletter is named, so
    // Ghost sends no email. It gives a repeated slug a number.
    const answer = await api("POST", "posts/?source=html", {
      json: {
        posts: [
          {
            title: input.title,
            // As a card of its own, Ghost keeps the HTML as it is.
            html: `<!--kg-card-begin: html-->\n${input.html}\n<!--kg-card-end: html-->`,
            status: "published",
            // Not shown to readers; a later try finds the post by it.
            codeinjection_head: markOf(input.deliveryId),
            // A site's own setting could put the post behind a sign-in.
            visibility: "public",
            ...(tags.length > 0 && { tags }),
            ...(input.excerpt && { custom_excerpt: input.excerpt }),
            ...(input.canonicalUrl && { canonical_url: input.canonicalUrl }),
            ...(image && {
              feature_image: image,
              feature_image_alt: cover.alt,
            }),
          },
        ],
      },
      timeoutMs: 45_000,
    });
    checkAnswer(answer, GHOST);

    return afterPosting(() => {
      const posts = (
        answer.json as {
          posts?: {
            id?: unknown;
            status?: unknown;
            visibility?: unknown;
            url?: unknown;
          }[];
        } | null
      )?.posts;
      const post = posts?.[0];
      if (typeof post?.id !== "string") {
        throw new Unclear("Ghost took the post, but its answer can't be read.");
      }
      if (post.status !== "published") {
        throw new Unclear(
          "Ghost saved the post but didn't publish it. Look at your site's list of posts.",
        );
      }
      if (post.visibility !== "public") {
        throw new Unclear(
          "Ghost published the post, but not for everybody to read. Look at who may see it on your site.",
        );
      }
      return { id: post.id, url: httpsUrl(post.url) };
    });
  },
});
