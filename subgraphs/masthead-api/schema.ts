/**
 * The types of the masthead-api subgraph, as `ph` descriptors. Their names
 * start with Masthead, because all subgraphs share one GraphQL schema.
 */
import { ph } from "document-model";

export const MastheadFeatures = ph.object("MastheadFeatures", {
  description: "What this Switchboard can do.",
  fields: {
    checksIdentity: ph.Boolean({
      required: true,
      description:
        "Whether people sign in. If not, the API believes the id they send.",
    }),
  },
});

export const MastheadRole = ph.enum("MastheadRole", {
  values: ["ADMIN", "EDITOR", "AUTHOR"],
});

export const MastheadDestinationRole = ph.enum("MastheadDestinationRole", {
  values: ["MAIN", "TEASER", "COPY", "POST"],
});

export const MastheadCaller = ph.input("MastheadCaller", {
  description: "Who is calling.",
  fields: {
    id: ph.String({
      description:
        "Only for a Switchboard without sign-in. Elsewhere the signed-in address counts, and this is ignored.",
    }),
    name: ph.String({
      description: "The name others see. Needed to set up or join.",
    }),
  },
});

export const MastheadMember = ph.object("MastheadMember", {
  fields: {
    id: ph.OID({ required: true }),
    name: ph.String({ required: true }),
    role: ph.ref(MastheadRole, { required: true }),
  },
});

export const MastheadMe = ph.object("MastheadMe", {
  fields: {
    member: ph.ref(MastheadMember, {
      description: "The caller, if they are a member of the publication.",
    }),
    maySetUp: ph.Boolean({ required: true }),
    mayJoin: ph.Boolean({ required: true }),
    reason: ph.String({
      description:
        "Why someone who isn't a member can neither set up nor join.",
    }),
  },
});

export const MastheadSetUpResult = ph.object("MastheadSetUpResult", {
  fields: {
    publicationId: ph.OID({ required: true }),
    openToEveryone: ph.Boolean({
      required: true,
      description: "Whether everyone can read and change the drive.",
    }),
    reason: ph.String({ description: "Why the drive is open to everyone." }),
  },
});

export const MastheadDestinationInput = ph.input("MastheadDestinationInput", {
  fields: {
    channelId: ph.OID({ required: true }),
    role: ph.ref(MastheadDestinationRole, { required: true }),
    delayMinutes: ph.Int({ required: true }),
  },
});

export const MastheadPresetUse = ph.object("MastheadPresetUse", {
  fields: {
    id: ph.OID({ required: true }),
    name: ph.String({ required: true }),
    disappears: ph.Boolean({
      required: true,
      description: "Whether the preset goes, too, or only loses the channel.",
    }),
  },
});

export const MastheadChannelUse = ph.object("MastheadChannelUse", {
  description: "What would change if a channel were removed.",
  fields: {
    presets: ph.list(ph.ref(MastheadPresetUse, { required: true }), {
      required: true,
    }),
  },
});
