/** Creating a publication, and closing its drive after it was opened. */
import type {
  BaseSubgraph,
  Context,
  SchemaBuilder,
  SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph } from "document-model";
import { Publication } from "../../document-models/publication/index.js";
import { NotSetUp } from "../../document-models/publication/v1/errors.js";
import { lookAgain } from "../../processors/post-index/queries.js";
import {
  mayProtect,
  publicationLock,
  requireCaller,
  requireDrive,
  requirePublication,
} from "./access.js";
import { createNames } from "./blog/names.js";
import { problem, refusal } from "./errors.js";
import { requireRoom, requireStorable } from "./door-checks.js";
import { askToFound, mayFound } from "./founders.js";
import { withLock } from "./locks.js";
import { closeAgain, writersOf } from "./permissions/drive.js";
import { findPublication, type DriveId } from "./permissions/find.js";
import { reconcileMembers } from "./permissions/groups.js";
import { makePublication } from "./permissions/new-publication.js";
import { MastheadFounderInput, MastheadNewPublication } from "./schema.js";
import {
  actions,
  CALL,
  checkedLanguage,
  checkedOrigin,
  checkedTimezone,
  DONE,
  freeSlug,
  now,
  SLUGS,
  slugsById,
} from "./shared.js";
import { rehearse } from "./writes.js";

/** Names those who can change the drive although only the Switchboard should. */
export async function writersWarning(driveId: DriveId): Promise<string | null> {
  const writers = await writersOf(driveId);
  if (writers.length === 0) return null;
  return `Whoever runs this Switchboard has given these people the right to change the drive past Masthead: ${writers.join(", ")}. The next change of members takes it away.`;
}

/**
 * The drive's address, for Connect. Made as Powerhouse makes its own for sync,
 * from where the caller has reached the Switchboard.
 */
export function addressOf(
  driveId: string,
  { headers }: Pick<Context, "headers">,
): string {
  const forwarded = (what: string) => {
    const value = headers[`x-forwarded-${what}`];
    return (Array.isArray(value) ? value[0] : value)?.split(",")[0].trim();
  };
  const host = forwarded("host") ?? headers.host ?? "";
  const prefix = forwarded("prefix")?.replace(/\/$/, "") ?? "";
  return `${forwarded("proto") ?? "http"}://${host}${prefix}/d/${driveId}`;
}

export const publicationEntries = <TSubgraph extends BaseSubgraph>(
  schema: SchemaBuilder<TSubgraph>,
): SubgraphSchemaEntry<TSubgraph>[] => [
  schema.mutation("mastheadCreatePublication", {
    description:
      "Creates a publication in a new drive of its own, with the caller as its admin. A drive that exists already can't become one.",
    args: {
      origin: ph.String({
        required: true,
        description:
          "Something random that the app makes for each new publication. Sent again, it never makes a second one: it finishes the first, or returns it.",
      }),
      name: ph.String({ required: true }),
      timezone: ph.String({
        required: true,
        description: "An IANA name, such as Europe/Berlin.",
      }),
      language: ph.String({
        required: true,
        description: "A language code, such as en or de-DE.",
      }),
      me: ph.ref(MastheadFounderInput, { required: true }),
    },
    type: ph.ref(MastheadNewPublication, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const founder = requireCaller(request, "create a publication");
      if (!mayFound(founder)) {
        throw problem("NOT_A_FOUNDER", askToFound(founder));
      }
      const input = {
        name: args.name,
        timezone: checkedTimezone(args.timezone),
        language: checkedLanguage(args.language),
        owner: { id: founder, name: checkedOwnName(args.me.name) },
      };
      const origin = checkedOrigin(args.origin);
      requireStorable(args);
      requireRoom([{ type: "SET_UP", ...args }]);
      return withLock(SLUGS, async () => {
        const slugs = await slugsById();
        // Not one that old links lead to, either.
        const old = await createNames(subgraph.relationalDb).all();
        const slug = freeSlug(
          input.name,
          new Set([...slugs.values(), ...old.map((one) => one.slug)]),
        );
        // Refused input must not leave anything behind.
        const setUp = (driveId: string) =>
          rehearse(Publication, Publication.utils.createDocument(), [
            actions.setUp({ ...input, driveId, slug, at: now() }),
          ]).state.global;
        setUp("");
        const { driveId, publicationId } = await makePublication({
          founder,
          origin,
          setUp,
          isTaken: (one, id) =>
            [...slugs].some(([other, its]) => other !== id && its === one),
        });
        lookAgain(publicationId);
        const address = addressOf(driveId, request);
        return { driveId, address, publicationId };
      });
    },
  }),

  schema.mutation("mastheadProtectDrive", {
    description:
      "Protects a publication's drive again, after an admin of the Switchboard has opened it or given it away. For admins of the Switchboard only.",
    args: CALL,
    type: DONE,
    resolve: async ({ args, request, subgraph }) => {
      const person = requireCaller(request, "protect a drive");
      const driveId = await requireDrive(subgraph, request, args.driveId);
      if (!mayProtect(person)) {
        throw problem(
          "FORBIDDEN",
          "Only whoever runs this Switchboard can protect the drive again. Ask them.",
        );
      }
      return withLock(publicationLock(driveId), async () => {
        // Any other drive is none of Masthead's business.
        const publication = await findPublication(driveId);
        if (!publication) throw refusal(new NotSetUp());
        const { members } = publication.state.global;
        await closeAgain(driveId, (address) =>
          members.some(({ id }) => id === address),
        );
        await requirePublication(driveId, person);
        await reconcileMembers(publication.header.id);
        return true;
      });
    },
  }),
];

function checkedOwnName(name: string): string {
  const trimmed = name.trim();
  if (trimmed) return trimmed;
  throw problem(
    "BLANK_NAME",
    "Enter your name, so the others know who you are.",
  );
}
