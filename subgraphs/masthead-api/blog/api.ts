/** The site of one's own, as an admin sets it. */
import type {
  BaseSubgraph,
  Context,
  SchemaBuilder,
  SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph } from "document-model";
import { can } from "../../../lib/roles.js";
import { UnsafeAddress } from "../../../lib/safe-fetch.js";
import { publicGate } from "../../../lib/blog/gate.js";
import { blogUrl, feedUrl } from "../../../lib/blog/links.js";
import {
  lookTwice,
  requireDrive,
  requireMember,
  type Member,
} from "../access.js";
import { fetchPublic } from "../publishing/files.js";
import { MastheadSite } from "../schema.js";
import { asMember, CALL, type Call } from "../shared.js";
import { lastCall } from "./calls.js";
import { blogBaseOf, tellSiteOfBlog } from "./runtime.js";
import { checkedAddress, checkedRefreshUrl, createSites } from "./sites.js";

/** What the member may see of it. The secret only if it is new. */
async function siteFor(
  subgraph: BaseSubgraph,
  { actor, publication }: Member,
  secret: string | null = null,
) {
  const { relationalDb } = subgraph;
  const { id } = publication.header;
  const sites = createSites(relationalDb);
  const site = await sites.of(id);
  const base = blogBaseOf(subgraph);
  const blog = { slug: publication.state.global.slug ?? "" };
  const shown = {
    blogAddress: blogUrl(blog, base),
    feedAddress: feedUrl(blog, "feed.xml", base),
    address: site?.address ?? null,
  };
  // Whoever may take an article down needs to know whether the site has heard.
  const last =
    site?.refresh_url && can(actor.role, "takeOffBlog", false)
      ? await lastCall(relationalDb, id)
      : undefined;
  const isAdmin = can(actor.role, "manageSettings", false);
  return {
    ...shown,
    refreshUrl: isAdmin ? (site?.refresh_url ?? null) : null,
    hasSecret: isAdmin ? site?.secret != null : null,
    ...{ secret, warning: null as string | null },
    lastCall: last
      ? {
          ...{ event: last.event, at: last.tried_at ?? last.made_at },
          ...{ tries: last.tries, problem: last.problem },
          ok: last.next_at === null ? last.problem === null : null,
        }
      : null,
  };
}

/** So long, an admin waits for a look at the site that they have set. */
const LOOK_MS = 10_000;

/**
 * Why Masthead can't open the site, if it never can: such as a name that leads
 * into the network here, and to a public server for everybody else.
 */
async function warningAbout(address: string): Promise<string | null> {
  try {
    const { answer } = await fetchPublic(new URL(address).origin, {
      signal: AbortSignal.timeout(LOOK_MS),
    });
    await answer.body?.cancel();
  } catch (error) {
    if (error instanceof UnsafeAddress) {
      const why = error.message.replace(" Paste the public address.", "");
      return `Masthead can't open your site from here: ${why} Readers may reach it all the same. But Masthead can't tell whether it shows an article, so it asks a person each time, after ten minutes, and teasers wait for that. Whoever looks after your workspace can change where the name leads.`;
    }
    // It can be down for a moment, or not be there yet.
  }
  return null;
}

/** Only for those who are signed in: a stranger could hold up readers by it. */
const first =
  <TCall extends { request: Context }, TResult>(
    resolve: (call: TCall) => TResult | Promise<TResult>,
  ) =>
  async (call: TCall): Promise<TResult> =>
    call.request.user
      ? publicGate().before(() => resolve(call))
      : resolve(call);

/** The builders for the API's schema, whose calls go before those of readers. */
export const beforeReaders = <TSubgraph extends BaseSubgraph>(
  schema: SchemaBuilder<TSubgraph>,
): SchemaBuilder<TSubgraph> => ({
  ...schema,
  query: (name, spec) =>
    schema.query(name, { ...spec, resolve: first(spec.resolve) }),
  mutation: (name, spec) =>
    schema.mutation(name, { ...spec, resolve: first(spec.resolve) }),
});

export const siteEntries = <TSubgraph extends BaseSubgraph>(
  schema: SchemaBuilder<TSubgraph>,
): SubgraphSchemaEntry<TSubgraph>[] => [
  schema.query("mastheadSite", {
    description:
      "Where the publication's blog is, and the site of one's own, if there is one. What it is called with is for admins.",
    args: CALL,
    type: ph.ref(MastheadSite, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const driveId = await requireDrive(subgraph, request, args.driveId);
      const member = await lookTwice(driveId, () =>
        requireMember(subgraph, request, driveId),
      );
      return siteFor(subgraph, member);
    },
  }),

  schema.mutation("mastheadSetSite", {
    description:
      "Sets both addresses of a site of one's own, in place of what was there. Without `address`, articles live on the built-in pages. The site is told that the blog has changed.",
    args: {
      ...CALL,
      address: ph.String({
        description:
          "Where articles live, with {slug} for the article's own part, such as https://blog.example.com/{slug}",
      }),
      refreshUrl: ph.String({
        description:
          "What Masthead calls when an article goes out, changes or is taken down.",
      }),
      newSecret: ph.Boolean({
        description:
          "Makes a new secret for the calls. The one before ends at once.",
      }),
    },
    type: ph.ref(MastheadSite, { required: true }),
    resolve: async (call: Call & { args: SiteArgs }) => {
      const { args, subgraph } = call;
      const address = checkedAddress(args.address);
      const refreshUrl = checkedRefreshUrl(args.refreshUrl);
      let publicationId = "";
      const site = await asMember(call, "manageSettings", async (member) => {
        publicationId = member.publication.header.id;
        const { secret } = await createSites(subgraph.relationalDb).save(
          publicationId,
          { address, refreshUrl, newSecret: args.newSecret ?? false },
        );
        return siteFor(subgraph, member, secret);
      });
      tellSiteOfBlog(publicationId);
      return { ...site, warning: address && (await warningAbout(address)) };
    },
  }),
];

interface SiteArgs {
  driveId: string;
  address?: string | null;
  refreshUrl?: string | null;
  newSecret?: boolean | null;
}
