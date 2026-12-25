/**
 * The draft of one delivery. Nobody else sees a draft: its page answers 404
 * without a secret that only DEV and its author have. Read on 2026-12-25:
 * - https://github.com/forem/forem/blob/main/app/controllers/concerns/api/articles_controller.rb
 *   (create and update answer with the rendered HTML; `me` lists own articles)
 * - https://github.com/forem/forem/blob/main/app/controllers/stories_controller.rb
 *   (`permission_denied?`)
 */
import { createHash } from "node:crypto";
import { isCertain, PostRefused, Unclear } from "../../shared/errors.js";
import { checkAnswer, request } from "../../shared/http.js";
import { DEV, DEV_API, type DevSignIn, headersOf } from "./api.js";

/** A comment in the text, which DEV doesn't show, to find the article by. */
export const markOf = (deliveryId: string) =>
  `<!-- masthead:${createHash("sha256").update(deliveryId).digest("hex").slice(0, 16)} -->`;

export interface Listed {
  id: number;
  published: boolean;
  url: unknown;
}

type Entry = Partial<Listed> & { body_markdown?: unknown };

/** The article with this mark, looked for among the published ones first. */
export async function find(
  signIn: DevSignIn,
  mark: string,
): Promise<Listed | undefined> {
  for (const list of ["published", "unpublished"]) {
    const answer = await request({
      method: "GET",
      url: `${DEV_API.address}/api/articles/me/${list}?per_page=50`,
      headers: headersOf(signIn),
      timeoutMs: 10_000,
    });
    checkAnswer(answer, DEV);
    if (!Array.isArray(answer.json)) {
      throw new Unclear("DEV's list of your articles can't be read.");
    }
    const mine = (answer.json as Entry[]).find(
      ({ body_markdown: body }) =>
        typeof body === "string" && body.includes(mark),
    );
    if (
      typeof mine?.id === "number" &&
      mine.published === (list === "published")
    ) {
      return mine as Listed;
    }
  }
  return undefined;
}

const NOT_SAVED =
  "DEV didn't save the draft as expected. Nothing was published; a draft may be in your DEV dashboard. Try again.";

/** While there is only a draft, every failure means that nothing is public. */
function nothingOut(error: unknown): never {
  throw isCertain(error) ? (error as Error) : new PostRefused(NOT_SAVED);
}

/**
 * Writes the article as a draft, a new one or the one with `id`, and returns
 * what DEV made of it.
 */
export async function save(
  signIn: DevSignIn,
  article: Record<string, unknown>,
  id?: number,
): Promise<{ id: number; html: string }> {
  const path = id === undefined ? "" : `/${id}`;
  const answer = await request({
    method: id === undefined ? "POST" : "PUT",
    url: `${DEV_API.address}/api/articles${path}`,
    headers: headersOf(signIn),
    json: { article: { ...article, published: false } },
    timeoutMs: 30_000,
  }).catch(nothingOut);
  // "Used already" means that an article like this one may be online.
  if (DEV.mayBeOnline?.(answer)) checkAnswer(answer, DEV);
  try {
    checkAnswer(answer, DEV);
  } catch (error) {
    nothingOut(error);
  }
  const draft = answer.json as { id?: unknown; body_html?: unknown } | null;
  if (typeof draft?.id !== "number" || typeof draft.body_html !== "string") {
    throw new PostRefused(NOT_SAVED);
  }
  return { id: draft.id, html: draft.body_html };
}
