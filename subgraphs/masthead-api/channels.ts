/** The places a publication posts to. Connecting them is another file's job. */
import type {
  BaseSubgraph,
  SchemaBuilder,
  SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph } from "document-model";
import { randomUUID } from "node:crypto";
import { Publication } from "../../document-models/publication/index.js";
import { ChannelNotFound } from "../../document-models/publication/v1/errors.js";
import { moduleById } from "../../integrations/registry.js";
import type { IntegrationModule } from "../../integrations/types.js";
import {
  lookTwice,
  requireDrive,
  requireMember,
  requireRole,
} from "./access.js";
import { problem, refusal } from "./errors.js";
import type { PublicationDocument } from "./permissions/find.js";
import { postsOf } from "./post-access.js";
import { MastheadChannelUse } from "./schema.js";
import {
  actions,
  asMember,
  CALL,
  change,
  DONE,
  type PublicationAction,
} from "./shared.js";
import { rehearse, write } from "./writes.js";

/** Where a hand-off channel's posts will be. Pasted links are compared with it. */
function checkedAddress(address: string): string {
  const url = URL.parse(address.trim());
  if (url?.protocol !== "https:") {
    throw problem(
      "INVALID_ADDRESS",
      "Enter the full address of your page there, starting with https://.",
    );
  }
  if (url.username || url.password) {
    throw problem(
      "INVALID_ADDRESS",
      "The address contains a user name or password. Take it out and try again.",
    );
  }
  // What follows ? or # isn't part of the place, and can hold a token.
  return url.origin + url.pathname.replace(/\/+$/, "");
}

function checkedModule(moduleId: string): IntegrationModule {
  const module = moduleById(moduleId.trim());
  if (module) return module;
  throw problem(
    "UNKNOWN_MODULE",
    "There is no such integration here. Choose one from the list.",
  );
}

/** Settings of a channel, each key once. They are public, never a secret. */
export function checkedSettings(
  settings: { key: string; value: string }[],
): { key: string; value: string }[] {
  const seen = new Set<string>();
  return settings.map(({ key: typed, value }) => {
    const key = typed.trim();
    if (!key) throw problem("BLANK_SETTING", "Each setting needs a name.");
    if (seen.has(key)) {
      throw problem(
        "DUPLICATE_SETTING",
        `The setting "${key}" is given twice. Keep one of them.`,
      );
    }
    seen.add(key);
    return { key, value };
  });
}

/** The posts of the publication that are to go to the channel. */
async function unfinishedPostsOn(
  channelId: string,
  publication: PublicationDocument,
): Promise<string[]> {
  const found: string[] = [];
  for (const post of await postsOf(publication)) {
    const { destinations, status } = post.state.global;
    if (status === "PUBLISHED" || status === "ARCHIVED") continue;
    if (destinations.some((place) => place.channelId === channelId)) {
      found.push(post.header.id);
    }
  }
  return found;
}

export const channelEntries = <TSubgraph extends BaseSubgraph>(
  schema: SchemaBuilder<TSubgraph>,
): SubgraphSchemaEntry<TSubgraph>[] => [
  schema.mutation("mastheadAddChannel", {
    description:
      "Adds a place to post to, and returns its id. A hand-off is ready at once; other channels still have to be connected.",
    args: {
      ...CALL,
      moduleId: ph.String({ required: true }),
      name: ph.String({ required: true }),
      address: ph.String({
        description:
          "For a hand-off: the https address of the page there. Links that people paste later must be on it.",
      }),
    },
    type: ph.OID({ required: true }),
    resolve: (call) =>
      asMember(call, "manageChannels", async ({ publication }) => {
        const { name, address } = call.args;
        const module = checkedModule(call.args.moduleId);
        const id = randomUUID();
        const add = (settings: { key: string; value: string }[]) =>
          actions.saveChannel({
            id,
            moduleId: module.id,
            name,
            settings: checkedSettings(settings),
          });
        let steps: PublicationAction[];
        if (module.delivery.kind === "handoff") {
          const value = checkedAddress(address ?? "");
          steps = [
            add([{ key: "address", value }]),
            actions.setChannelConnection({ id, state: "CONNECTED" }),
          ];
        } else if (address != null) {
          throw problem(
            "ADDRESS_NOT_USED",
            `${module.name} takes no address. Leave it out.`,
          );
        } else steps = [add([])];
        await write(call.request, Publication, publication, steps);
        return id;
      }),
  }),

  schema.mutation("mastheadRenameChannel", {
    args: {
      ...CALL,
      id: ph.OID({ required: true }),
      name: ph.String({ required: true }),
    },
    type: DONE,
    resolve: (call) =>
      change(call, "manageChannels", ({ state }) => {
        const { id, name } = call.args;
        const channel = state.global.channels.find((one) => one.id === id);
        if (!channel) throw refusal(new ChannelNotFound());
        return [actions.saveChannel({ id, moduleId: channel.moduleId, name })];
      }),
  }),

  schema.mutation("mastheadSetChannelEnabled", {
    description: "Switches a channel on or off. It keeps its connection.",
    args: {
      ...CALL,
      id: ph.OID({ required: true }),
      enabled: ph.Boolean({ required: true }),
    },
    type: DONE,
    resolve: (call) =>
      change(call, "manageChannels", () => [
        actions.setChannelEnabled({
          id: call.args.id,
          enabled: call.args.enabled,
        }),
      ]),
  }),

  schema.mutation("mastheadRemoveChannel", {
    description:
      "Removes a channel, also from the presets that use it. See mastheadChannelUse.",
    args: { ...CALL, id: ph.OID({ required: true }) },
    type: DONE,
    resolve: (call) =>
      change(call, "manageChannels", () => [
        actions.removeChannel({ id: call.args.id }),
      ]),
  }),

  schema.query("mastheadChannelUse", {
    description: "What would change if a channel were removed.",
    args: { ...CALL, channelId: ph.OID({ required: true }) },
    type: ph.ref(MastheadChannelUse, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const driveId = await requireDrive(subgraph, request, args.driveId);
      const member = await lookTwice(driveId, () =>
        requireMember(subgraph, request, driveId),
      );
      requireRole(member, "manageChannels");
      const { presets } = member.publication.state.global;
      const left = rehearse(Publication, member.publication, [
        actions.removeChannel({ id: args.channelId }),
      ]).state.global.presets;
      return {
        presets: presets.flatMap(({ id, name, destinations }) => {
          const after = left.find((preset) => preset.id === id);
          if (after?.destinations.length === destinations.length) return [];
          return [{ id, name, disappears: after === undefined }];
        }),
        postIds: await unfinishedPostsOn(args.channelId, member.publication),
      };
    },
  }),
];
