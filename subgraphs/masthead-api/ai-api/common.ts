/** What the calls of the AI have in common. */
import { ph } from "document-model";
import type { Action } from "../../../lib/roles.js";
import { requireMember, requireRole, type Member } from "../access.js";
import type { Asker } from "../ai/deps.js";
import { badInput, tooLong } from "../ai/problems.js";
import { CALL, type Call } from "../shared.js";
import { once, type ActionName, type Place } from "./requests.js";
import { aiRuntime, type Runtime } from "./runtime.js";

export { CALL };

export const PAID = { ...CALL, request: ph.String({ required: true }) };

export interface Asked extends Runtime {
  member: Member;
}

/**
 * For a member whose role allows it. This comes before anything that costs
 * time or money, and before anything is said about what was asked for.
 */
export async function asked(
  { args, request, subgraph }: Call,
  needs?: Action,
): Promise<Asked> {
  const member = await requireMember(subgraph, request, args.driveId);
  if (needs) requireRole(member, needs);
  return { ...(await aiRuntime(subgraph)), member };
}

export const ownerOf = ({ member }: Asked) => ({
  publicationId: member.publication.header.id,
  actorId: member.actor.id,
});

/** Who asks, with what the publication's document says about itself. */
export function askerOf({ member }: Asked): Asker {
  const { name, tagline, language, styleGuide } =
    member.publication.state.global;
  return {
    actorId: member.actor.id,
    publication: {
      id: member.publication.header.id,
      name: name ?? null,
      tagline: tagline ?? null,
      language: language ?? null,
      styleGuide: styleGuide ?? null,
    },
  };
}

/** A paid call: once for each request id of the person. */
export function paid<T>(
  to: Asked,
  args: { driveId: string; request: string },
  action: ActionName,
  make: () => Promise<T>,
  place?: Place,
): Promise<T> {
  const { driveId: _, request, ...input } = args;
  return once(to, ownerOf(to), request, action, input, make, place);
}

/** Refuses a text from the page that is longer than it can be. */
export function atMost(
  most: number,
  ...values: (string | null | undefined)[]
): void {
  if (values.some((value) => (value?.length ?? 0) > most)) throw tooLong();
}

export const LENGTHS = {
  title: 300,
  excerpt: 2_000,
  text: 100_000,
  brief: 10_000,
  theme: 2_000,
  instruction: 2_000,
  titles: 100,
  shape: 20,
  id: 255,
} as const;

export function checkedIds(...ids: (string | null | undefined)[]): void {
  if (ids.some((id) => (id?.length ?? 0) > 1024)) {
    throw badInput("An id is too long. Reload the page.");
  }
}

/** A post as the page has it, within the limits. */
export function postOf(args: { title: string; excerpt: string; text: string }) {
  const { title, excerpt, text } = args;
  atMost(LENGTHS.title, title);
  atMost(LENGTHS.excerpt, excerpt);
  atMost(LENGTHS.text, text);
  return { title, excerpt, text };
}
