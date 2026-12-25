/**
 * The draft of one delivery. Nobody else sees a draft: its page answers 404
 * without a secret that only DEV and its author have. Read on 2026-12-25:
 * - https://github.com/forem/forem/blob/main/app/controllers/concerns/api/articles_controller.rb
 *   (create and update answer with the rendered HTML; `me` lists own articles)
 * - https://github.com/forem/forem/blob/main/app/controllers/stories_controller.rb
 *   (`permission_denied?`)
 */
import { savedTitle } from "../../../integrations/dev/title.js";
import { isCertain, PostRefused, Unclear } from "../../shared/errors.js";
import { checkAnswer, request } from "../../shared/http.js";
import { ANY_MARK } from "../../shared/mark.js";
import { DEV, DEV_API, type DevSignIn, headersOf } from "./api.js";

export interface Listed {
  id: number;
  published: boolean;
  url: unknown;
  /** Whether it is of this delivery, not of an earlier one. */
  isMine: boolean;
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
    ) ??
    // DEV saved the title without the signs it takes out.
    ours.find((draft) => draft.title === savedTitle(title))
  );
}

/**
 * The article with this mark. With `like`, else an earlier try's draft. The
 * drafts are read first, so that one published in between isn't missed.
 */
export async function find(
  signIn: DevSignIn,
  mark: string,
  like?: Like,
): Promise<Listed | undefined> {
  const isListed = (entry: Entry | undefined, published: boolean) =>
    typeof entry?.id === "number" && entry.published === published;
  const marked = (entry: Entry) => bodyOf(entry).includes(mark);
  const listed = (entry: Entry, isMine: boolean) =>
    ({ ...entry, isMine }) as Listed;

  const drafts = (await listOf(signIn, "unpublished")).filter((entry) =>
    isListed(entry, false),
  );
  const online = (await listOf(signIn, "published")).find(marked);
  if (online && isListed(online, true)) return listed(online, true);
  const mine = drafts.find(marked);
  if (mine) return listed(mine, true);
  const older = like && earlier(drafts, like);
  return older && listed(older, false);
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
): Promise<{ id: number; title: string; html: string }> {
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
  const draft = answer.json as {
    id?: unknown;
    title?: unknown;
    body_html?: unknown;
  } | null;
  if (
    typeof draft?.id !== "number" ||
    typeof draft.title !== "string" ||
    typeof draft.body_html !== "string"
  ) {
    throw new PostRefused(NOT_SAVED);
  }
  return { id: draft.id, title: draft.title, html: draft.body_html };
}
