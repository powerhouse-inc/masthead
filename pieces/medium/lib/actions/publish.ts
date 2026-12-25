import { IMAGE, MAX_TAGS } from "../../../../integrations/medium/limits.js";
import { afterPosting, Unclear } from "../../../shared/errors.js";
import { escapeHtml } from "../../../shared/html.js";
import { checkAnswer, httpsUrl, request } from "../../../shared/http.js";
import { coverOf, fetchMedia } from "../../../shared/media.js";
import { publishAction } from "../../../shared/publish.js";
import {
  headersOf,
  MEDIUM,
  MEDIUM_API,
  type MediumSignIn,
  userOf,
} from "../api.js";
import { mediumAuth } from "../auth.js";

/** Medium keeps a copy of the image and returns its address. */
async function upload(signIn: MediumSignIn, file: File) {
  const form = new FormData();
  form.set("image", file);
  const answer = await request({
    method: "POST",
    url: `${MEDIUM_API.address}/v1/images`,
    headers: headersOf(signIn),
    form,
    timeoutMs: 90_000,
  });
  checkAnswer(answer, MEDIUM);
  const url = (answer.json as { data?: { url?: unknown } } | null)?.data?.url;
  if (typeof url !== "string") {
    throw new Unclear("Medium's answer to the upload can't be read.");
  }
  return url;
}

export const mediumPublishAction = publishAction({
  auth: mediumAuth,
  // Loading 60, the account 10, uploading 90 and posting 45 seconds.
  timeoutSeconds: 240,
  // Medium can't be asked what an earlier try did, so after one, nothing
  // says "refused".
  lookUp: ({ input }) =>
    Promise.resolve(input.repeat ? { unfinished: true } : undefined),
  async publish({ auth, input }) {
    const cover = coverOf(input.media);
    const file = cover && (await fetchMedia(cover, IMAGE));
    const { id } = await userOf(auth.props);
    const image = file && (await upload(auth.props, file));
    const tags = input.tags.map((tag) => tag.trim()).filter(Boolean);
    // The title of a story is part of its content.
    const content = [
      `<h1>${escapeHtml(input.title)}</h1>`,
      image &&
        `<figure><img src="${escapeHtml(image)}" alt="${escapeHtml(cover.alt)}"></figure>`,
      input.html,
    ];

    // The one request that puts the story online. Medium knows no key for a
    // repeated request.
    const answer = await request({
      method: "POST",
      url: `${MEDIUM_API.address}/v1/users/${encodeURIComponent(id)}/posts`,
      headers: headersOf(auth.props),
      json: {
        title: input.title,
        contentFormat: "html",
        content: content.filter(Boolean).join("\n"),
        ...(tags.length > 0 && { tags: tags.slice(0, MAX_TAGS) }),
        ...(input.canonicalUrl && { canonicalUrl: input.canonicalUrl }),
        publishStatus: "public",
      },
      timeoutMs: 45_000,
    });
    checkAnswer(answer, MEDIUM);

    return afterPosting(() => {
      const story = (
        answer.json as {
          data?: { id?: unknown; url?: unknown; publishStatus?: unknown };
        } | null
      )?.data;
      if (typeof story?.id !== "string") {
        throw new Unclear(
          "Medium took the story, but its answer can't be read.",
        );
      }
      if (story.publishStatus !== "public") {
        throw new Unclear(
          "Medium saved the story but may not have published it. Look at your stories on Medium.",
        );
      }
      return { id: story.id, url: httpsUrl(story.url) };
    });
  },
});
