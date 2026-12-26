/**
 * The types of the masthead-api subgraph, as `ph` descriptors. Their names
 * start with Masthead, because all subgraphs share one GraphQL schema.
 */
import { ph } from "document-model";

export const MastheadFeatures = ph.object("MastheadFeatures", {
  description: "Whether Masthead can run on this Switchboard.",
  fields: {
    ready: ph.Boolean({
      required: true,
      description:
        "Whether the Switchboard enforces who may do what. If not, everything is refused.",
    }),
    missing: ph.list(ph.String({ required: true }), {
      required: true,
      description: "What whoever runs the Switchboard has to do first.",
    }),
    ai: ph.Boolean({
      required: true,
      description:
        "Whether the Switchboard has a key for AI. A publication may also have one of its own.",
    }),
    aiMissing: ph.list(ph.String({ required: true }), {
      required: true,
      description: "What whoever runs the Switchboard can still set for AI.",
    }),
  },
});

export const MastheadRole = ph.enum("MastheadRole", {
  values: ["ADMIN", "EDITOR", "AUTHOR"],
});

export const MastheadDestinationRole = ph.enum("MastheadDestinationRole", {
  values: ["MAIN", "TEASER", "COPY", "POST"],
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
    publicationId: ph.OID({
      description:
        "The drive's publication, for its members. Any other in the drive isn't Masthead's.",
    }),
    mayCreate: ph.Boolean({
      required: true,
      description: "Whether the caller may create a publication of their own.",
    }),
    mayProtect: ph.Boolean({
      required: true,
      description:
        "Whether the drive isn't protected, and the caller may change that.",
    }),
    reason: ph.String({
      description:
        "Why the caller can't work here, and whom to ask. Without a drive: why they can't create a publication.",
    }),
    warning: ph.String({
      description:
        "For admins: who else can change the drive, past Masthead's rules.",
    }),
  },
});

export const MastheadFounderInput = ph.input("MastheadFounderInput", {
  fields: {
    name: ph.String({
      required: true,
      description: "The name that the other members will see.",
    }),
  },
});

export const MastheadNewPublication = ph.object("MastheadNewPublication", {
  fields: {
    driveId: ph.OID({ required: true }),
    address: ph.String({
      required: true,
      description: "For adding the drive in Connect, for all its members.",
    }),
    publicationId: ph.OID({ required: true }),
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
