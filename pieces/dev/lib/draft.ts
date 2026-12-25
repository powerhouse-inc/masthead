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

/** How every mark starts. */
const ANY_MARK = "<!-- masthead:";

/** A comment in the text, which DEV doesn't show, to find the article by. */
export const markOf = (deliveryId: string) =>
  `${ANY_MARK}${createHash("sha256").update(deliveryId).digest("hex").slice(0, 16)} -->`;

export interface Listed {
  id: number;
  published: boolean;
  url: unknown;
}

type Entry = Partial<Listed> & {
  body_markdown?: unknown;
  title?: unknown;
  canonical_url?: unknown;
  published_at?: unknown;
};

/** What an earlier try's article has in common with this one. */
export interface Like {
  title: string;
  canonicalUrl?: string;
}

async function listOf(signIn: DevSignIn, list: string): Promise<Entry[]> {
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
  return answer.json as Entry[];
}

const bodyOf = ({ body_markdown: body }: Entry) =>
  typeof body === "string" ? body : "";

const oneLine = (title: unknown) =>
  typeof title === "string" ? title.replace(/\s+/g, " ").trim() : "";

/**
 * A draft that Masthead saved for the same article under another delivery id,
 * as after a refusal. Only one that was never online: a person's own drafts and
 * articles they took down stay as they are.
 */
function earlier(drafts: Entry[], { title, canonicalUrl }: Like) {
  const ours = drafts.filter(
    (draft) => !draft.published_at && bodyOf(draft).includes(ANY_MARK),
  );
  return (
    ours.find(
      (draft) => canonicalUrl && draft.canonical_url === canonicalUrl,
    ) ?? ours.find((draft) => oneLine(draft.title) === oneLine(title))
  );
}

/**
 * The article with this mark, looked for among the published ones first. With
 * `like`, else an earlier try's draft.
 */
export async function find(
  signIn: DevSignIn,
  mark: string,
  like?: Like,
): Promise<Listed | undefined> {
  const isListed = (entry: Entry | undefined, published: boolean) =>
    typeof entry?.id === "number" && entry.published === published;
  const marked = (entry: Entry) => bodyOf(entry).includes(mark);

  const online = (await listOf(signIn, "published")).find(marked);
  if (isListed(online, true)) return online as Listed;
  const drafts = (await listOf(signIn, "unpublished")).filter((entry) =>
    isListed(entry, false),
  );
  const draft = drafts.find(marked) ?? (like && earlier(drafts, like));
  return draft as Listed | undefined;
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
