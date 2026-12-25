import { setTimeout as sleep } from "node:timers/promises";
import type { PublishInput } from "../../../../integrations/types.js";
import { MAX_TAGS } from "../../../../integrations/dev/limits.js";
import {
  afterPosting,
  isCertain,
  PostRefused,
  Unclear,
} from "../../../shared/errors.js";
import { checkAnswer, httpsUrl, request } from "../../../shared/http.js";
import { markOf } from "../../../shared/mark.js";
import { asText } from "../../../shared/markdown.js";
import { coverOf } from "../../../shared/media.js";
import { type Found, publishAction } from "../../../shared/publish.js";
import { spellSigns } from "../../../shared/tags.js";
import { DEV, DEV_API, type DevSignIn, headersOf } from "../api.js";
import { devAuth } from "../auth.js";
import { checkDraft, checkTitle } from "../check.js";
import { find, save } from "../draft.js";

/** A tag of DEV is one word of letters and digits, at most 30. */
function tagsOf(tags: string[]): string[] {
  const words = tags.map((tag) =>
    spellSigns(tag.normalize("NFC"))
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

/** A draft has no time of publishing, and an address that will change. */
const isPublic = (published: unknown, url: string | null) =>
  typeof published === "string" &&
  published !== "" &&
  !url?.includes("-temp-slug-");

type Article = Record<string, unknown> & { title: string };

/** The article is online, and not as approved. */
class Differs extends Unclear {}

/**
 * The one request that puts the article online. It sends the whole article, so
 * that nothing unchecked goes out, whatever happened to the draft since.
 */
async function publishDraft(
  signIn: DevSignIn,
  id: number,
  article: Article,
  input: PublishInput,
) {
  await sleep(DEV_API.pauseMs);
  const answer = await request({
    method: "PUT",
    url: `${DEV_API.address}/api/articles/${id}`,
    headers: headersOf(signIn),
    json: { article: { ...article, published: true } },
  });
  checkAnswer(answer, DEV);

  return afterPosting(() => {
    const online = answer.json as {
      url?: unknown;
      title?: unknown;
      body_html?: unknown;
      published_at?: unknown;
    } | null;
    const url = httpsUrl(online?.url);
    if (!isPublic(online?.published_at, url)) {
      throw new Unclear(
        "DEV may not have published the article. Look at your dashboard on DEV.",
      );
    }
    try {
      checkTitle(input.title, String(online?.title));
      const html = online?.body_html;
      checkDraft(input.markdown, typeof html === "string" ? html : "");
    } catch {
      throw new Differs(
        "DEV published the article, but not as approved. Look at it on DEV.",
      );
    }
    return { id: String(id), url };
  });
}

/**
 * Publishes a draft. After an answer that says nothing, DEV is asked how the
 * article stands: publishing it again makes no second one, so what is still a
 * draft is tried once more.
 */
async function goOnline(
  signIn: DevSignIn,
  id: number,
  article: Article,
  input: PublishInput,
) {
  const state = () =>
    find(signIn, markOf(input.deliveryId)).catch(() => undefined);
  const online = (url: unknown) => ({ id: String(id), url: httpsUrl(url) });
  try {
    return await publishDraft(signIn, id, article, input);
  } catch (error) {
    // DEV said no, or it said what it published.
    if (isCertain(error) || error instanceof Differs) throw error;
    const first = await state();
    if (first?.published) return online(first.url);
    if (!first) throw error;
    // Whatever the second attempt says, the first one may still arrive.
    const again = await publishDraft(signIn, id, article, input).catch(
      (second: unknown) => {
        if (second instanceof Differs) throw second;
        return undefined;
      },
    );
    if (again) return again;
    const second = await state();
    if (second?.published) return online(second.url);
    throw error;
  }
}

export const devPublishAction = publishAction({
  auth: devAuth,
  // Two lists, a draft, and at most two times publishing and two lists.
  timeoutSeconds: 240,
  async lookUp({
    auth,
    input,
  }): Promise<Found<{ id: number }, { id: number }>> {
    const mark = markOf(input.deliveryId);
    const found = await find(auth.props, mark, input);
    if (!found) return undefined;
    const { id, url, published, isMine } = found;
    if (published) {
      return { published: { id: String(id), url: httpsUrl(url) } };
    }
    // An earlier delivery was refused, so nothing of it is on its way.
    return isMine ? { unfinished: { id } } : { session: { id } };
  },
  async publish({ auth, input, unfinished, session }) {
    const cover = coverAddress(input.media);
    // DEV runs templates and HTML, which the approved page shows as text.
    // With the mark first, it reads no settings from a `---` in the text.
    const body = asText(input.markdown, { liquid: true });
    const article = {
      title: input.title,
      body_markdown: `${markOf(input.deliveryId)}\n\n${body}`,
      tags: tagsOf(input.tags),
      description: input.excerpt,
      // Null clears what an older draft of this delivery had.
      canonical_url: input.canonicalUrl ?? null,
      main_image: cover ?? null,
    };

    const draft = await save(auth.props, article, (unfinished ?? session)?.id);
    checkTitle(input.title, draft.title);
    checkDraft(input.markdown, draft.html);
    return goOnline(auth.props, draft.id, article, input);
  },
});
