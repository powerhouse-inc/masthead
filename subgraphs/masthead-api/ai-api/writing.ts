/**
 * What AI writes: suggestions only, so nothing here writes into a post. The
 * text comes from the page, as it may not be saved yet.
 */
import type {
  BaseSubgraph,
  SchemaBuilder,
  SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph } from "document-model";
import { ChannelNotFound } from "../../../document-models/publication/v1/errors.js";
import { moduleById } from "../../../integrations/registry.js";
import { tooLong } from "../ai/problems.js";
import type { TeaserChannel } from "../ai/teasers.js";
import { check, draft, ideas, rewrite, teasers } from "../ai/text.js";
import type { PublicationDocument } from "../permissions/find.js";
import { refusal } from "../errors.js";
import { asked, askerOf, atMost, LENGTHS, paid, PAID } from "./common.js";
import {
  MastheadAiCheck,
  MastheadAiDraft,
  MastheadAiIdeas,
  MastheadAiRewrite,
  MastheadAiTeasers,
} from "./schema.js";

const required = () => ph.String({ required: true });
const list = () => ph.list(required(), { required: true });
const POST = { title: required(), excerpt: required(), text: required() };

function postOf(args: { title: string; excerpt: string; text: string }) {
  const { title, excerpt, text } = args;
  atMost(LENGTHS.title, title);
  atMost(LENGTHS.excerpt, excerpt);
  atMost(LENGTHS.text, text);
  return { title, excerpt, text };
}

/** The channel's module, with the limit that this connection has. */
function teaserChannel(
  { state }: PublicationDocument,
  id: string,
  withMedia: boolean,
): TeaserChannel {
  const channel = state.global.channels.find((one) => one.id === id);
  const module = channel && moduleById(channel.moduleId);
  if (!channel || !module) throw refusal(new ChannelNotFound());
  const { content } = module;
  const own = content.maxLengthFor?.(channel.settings) ?? content.maxLength;
  const media = withMedia ? content.maxLengthWithMedia : undefined;
  const limits = [own, media].filter((limit) => limit !== undefined);
  const maxLength = limits.length > 0 ? Math.min(...limits) : undefined;
  return { id, module: { ...module, content: { ...content, maxLength } } };
}

export const writingEntries = <TSubgraph extends BaseSubgraph>(
  schema: SchemaBuilder<TSubgraph>,
): SubgraphSchemaEntry<TSubgraph>[] => [
  schema.mutation("mastheadAiIdeas", {
    description: "Suggests posts from a theme and the titles there are.",
    args: {
      ...PAID,
      theme: required(),
      recentTitles: list(),
      count: ph.Int({ required: true }),
    },
    type: ph.ref(MastheadAiIdeas, { required: true }),
    resolve: async (call) => {
      const to = await asked(call, "useTextAi");
      const { theme, recentTitles, count } = call.args;
      atMost(LENGTHS.theme, theme);
      atMost(LENGTHS.title, ...recentTitles);
      if (recentTitles.length > LENGTHS.titles) throw tooLong();
      return paid(to, call.args, "ideas", () =>
        ideas(to.kit, {
          ...askerOf(to),
          theme,
          recentTitles: [...recentTitles],
          count,
        }),
      );
    },
  }),

  schema.mutation("mastheadAiDraft", {
    description: "Drafts a post from a brief.",
    args: { ...PAID, brief: required() },
    type: ph.ref(MastheadAiDraft, { required: true }),
    resolve: async (call) => {
      const to = await asked(call, "useTextAi");
      const { brief } = call.args;
      atMost(LENGTHS.brief, brief);
      return paid(to, call.args, "draft", () =>
        draft(to.kit, { ...askerOf(to), brief }),
      );
    },
  }),

  schema.mutation("mastheadAiRewrite", {
    description: "Rewrites a text, or a selection of it, as asked.",
    args: {
      ...PAID,
      text: required(),
      selection: ph.String(),
      instruction: required(),
    },
    type: ph.ref(MastheadAiRewrite, { required: true }),
    resolve: async (call) => {
      const to = await asked(call, "useTextAi");
      const { text, instruction } = call.args;
      const selection = call.args.selection ?? undefined;
      atMost(LENGTHS.text, text, selection);
      atMost(LENGTHS.instruction, instruction);
      return paid(to, call.args, "rewrite", () =>
        rewrite(to.kit, { ...askerOf(to), text, selection, instruction }),
      );
    },
  }),

  schema.mutation("mastheadAiTeasers", {
    description: "One teaser for each channel, within its limit.",
    args: {
      ...PAID,
      ...POST,
      channelIds: list(),
      withMedia: ph.Boolean(),
    },
    type: ph.ref(MastheadAiTeasers, { required: true }),
    resolve: async (call) => {
      const to = await asked(call, "useTextAi");
      const post = postOf(call.args);
      const channels = call.args.channelIds.map((id) =>
        teaserChannel(to.member.publication, id, call.args.withMedia === true),
      );
      return paid(to, call.args, "teasers", () =>
        teasers(to.kit, { ...askerOf(to), post, channels }),
      );
    },
  }),

  schema.mutation("mastheadAiCheck", {
    description: "Remarks on a post for its author and reviewer.",
    args: { ...PAID, ...POST },
    type: ph.ref(MastheadAiCheck, { required: true }),
    resolve: async (call) => {
      const to = await asked(call, "useTextAi");
      const post = postOf(call.args);
      return paid(to, call.args, "check", () =>
        check(to.kit, { ...askerOf(to), post }),
      );
    },
  }),
];
