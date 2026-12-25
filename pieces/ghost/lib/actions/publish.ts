import {
  IMAGE,
  MAX_ALT,
  MAX_EXCERPT,
  MAX_TITLE,
} from "../../../../integrations/ghost/limits.js";
import type { PublishInput } from "../../../../integrations/types.js";
import { afterPosting, PostRefused, Unclear } from "../../../shared/errors.js";
import { checkAnswer, httpsUrl } from "../../../shared/http.js";
import { coverOf, fetchMedia } from "../../../shared/media.js";
import { publishAction } from "../../../shared/publish.js";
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
    if (Array.from(value).length > most) {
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

export const ghostPublishAction = publishAction({
  auth: ghostAuth,
  // Loading 60, uploading 90 and posting 45 seconds.
  timeoutSeconds: 240,
  async publish({ auth, input }) {
    const api = connect(auth.props);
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
