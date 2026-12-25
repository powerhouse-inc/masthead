/** What the areas of the publication's API have in common. */
import type { BaseSubgraph, Context } from "@powerhousedao/reactor-api";
import { ph, type ActionOf } from "document-model";
import { Publication } from "../../document-models/publication/index.js";
import type { Action } from "../../lib/roles.js";
import { requireRole, withMember, type Member } from "./access.js";
import { problem } from "./errors.js";
import {
  findPublications,
  type PublicationDocument,
} from "./permissions/find.js";
import { write } from "./writes.js";

export const { actions } = Publication;

export type PublicationAction = ActionOf<typeof Publication>;

/** What every resolver here gets, whatever else it takes. */
export interface Call {
  args: { driveId: string };
  request: Context;
  subgraph: BaseSubgraph;
}

export const now = () => new Date().toISOString();

/** The argument that all but `mastheadFeatures` take: a drive's id or slug. */
export const CALL = { driveId: ph.String({ required: true }) };

export const DONE = ph.Boolean({ required: true });

// ── changing the publication ──────────────────────────────────────────────

/** Runs the task for a member whose role allows the action. */
export const asMember = <T>(
  { args, request, subgraph }: Call,
  needs: Action,
  task: (member: Member) => Promise<T>,
): Promise<T> =>
  withMember(subgraph, request, args.driveId, async (member) => {
    requireRole(member, needs);
    return task(member);
  });

/** Applies actions to the publication, for a member whose role allows it. */
export const change = (
  call: Call,
  needs: Action,
  build: (publication: PublicationDocument) => PublicationAction[],
): Promise<boolean> =>
  asMember(call, needs, async ({ publication }) => {
    await write(call.request, Publication, publication, build(publication));
    return true;
  });

// ── creating something once ───────────────────────────────────────────────

/** Too short, and somebody could send the same one twice by chance. */
export function checkedOrigin(origin: string): string {
  if (origin.length >= 16 && origin.length <= 200) return origin;
  throw problem(
    "INVALID_ORIGIN",
    "The app has to send something random with whatever is new, 16 to 200 characters long. Reload the page and try again.",
  );
}

// ── checks on settings ────────────────────────────────────────────────────

export function checkedTimezone(timezone: string): string {
  try {
    // An offset such as +02:00 passes as well, but knows no summer time.
    if (/^[+-]/.test(timezone)) throw new RangeError();
    new Intl.DateTimeFormat("en", { timeZone: timezone });
    return timezone;
  } catch {
    throw problem(
      "UNKNOWN_TIMEZONE",
      "This time zone isn't known. Choose one such as Europe/Berlin.",
    );
  }
}

/** The language in its usual spelling, such as `de-DE`. */
export function checkedLanguage(language: string): string {
  try {
    return Intl.getCanonicalLocales(language)[0];
  } catch {
    throw problem(
      "UNKNOWN_LANGUAGE",
      "This language isn't known. Choose one by its code, such as en or de-DE.",
    );
  }
}

const SLUG_LENGTH = 60;

/** Held while a slug is compared with all others and then stored. */
export const SLUGS = "publication-slugs";

/** The slug of each publication on this Switchboard, by its id. */
export async function slugsById(): Promise<Map<string, string>> {
  const publications = await findPublications();
  return new Map(
    publications.map(({ header, state }) => [
      header.id,
      state.global.slug ?? "",
    ]),
  );
}

function slugFrom(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll("ß", "ss")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-/, "");
  return cut(slug, SLUG_LENGTH) || "publication";
}

const cut = (slug: string, length: number) =>
  slug.slice(0, length).replace(/-$/, "");

export function freeSlug(name: string, taken: ReadonlySet<unknown>): string {
  const slug = slugFrom(name);
  let free = slug;
  for (let n = 2; taken.has(free); n++) {
    const suffix = `-${n}`;
    free = cut(slug, SLUG_LENGTH - suffix.length) + suffix;
  }
  return free;
}
