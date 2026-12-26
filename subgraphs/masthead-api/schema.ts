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
    workflows: ph.Boolean({
      required: true,
      description:
        "Whether channels can be connected. Without workflows, only the blog and hand-offs work.",
    }),
    workflowsMissing: ph.String({
      description: "Why not, and what whoever runs the Switchboard can do.",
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

export const MastheadConnectionState = ph.enum("MastheadConnectionState", {
  values: ["DISCONNECTED", "CONNECTED", "NEEDS_RECONNECT"],
});

export const MastheadConnection = ph.object("MastheadConnection", {
  description: "How a channel is connected, as of right now.",
  fields: {
    state: ph.ref(MastheadConnectionState, { required: true }),
    account: ph.String({ description: "Whose account it posts to." }),
    readers: ph.Int({
      description:
        "For a newsletter: how many people get it. Null if that isn't known.",
    }),
    countedAt: ph.DateTime({ description: "When the readers were counted." }),
    problem: ph.String({
      description: "What is wrong, and what to do about it.",
    }),
    signIn: ph.Boolean({
      required: true,
      description:
        "Whether the person has to sign in now on the channel's own page. See mastheadStartSignIn.",
    }),
  },
});

export const MastheadFieldType = ph.enum("MastheadFieldType", {
  values: ["TEXT", "LONG_TEXT", "YES_NO", "CHOICE"],
});

export const MastheadFieldOption = ph.object("MastheadFieldOption", {
  fields: {
    label: ph.String({ required: true }),
    value: ph.String({ required: true }),
  },
});

export const MastheadField = ph.object("MastheadField", {
  fields: {
    name: ph.String({ required: true }),
    label: ph.String({ required: true }),
    description: ph.String(),
    required: ph.Boolean({ required: true }),
    secret: ph.Boolean({
      required: true,
      description: "Whether to hide what is typed. It is never shown again.",
    }),
    type: ph.ref(MastheadFieldType, { required: true }),
    options: ph.list(ph.ref(MastheadFieldOption, { required: true }), {
      required: true,
      description: "For a CHOICE.",
    }),
    defaultValue: ph.String({
      description: "What counts if the field stays empty.",
    }),
  },
});

export const MastheadConnectForm = ph.object("MastheadConnectForm", {
  fields: {
    description: ph.String({
      description: "Where the person finds what to enter.",
    }),
    redirectUri: ph.String({
      description:
        "To show above the fields, with a button to copy it: the address to register with the developer app, letter by letter. Null for other channels, and if the Switchboard doesn't know its own address.",
    }),
    signIn: ph.Boolean({
      required: true,
      description: "Whether signing in on the channel's own page comes next.",
    }),
    fields: ph.list(ph.ref(MastheadField, { required: true }), {
      required: true,
    }),
  },
});

export const MastheadFieldInput = ph.input("MastheadFieldInput", {
  fields: {
    name: ph.String({ required: true }),
    value: ph.String({
      required: true,
      description: "For YES_NO, true or false.",
    }),
  },
});
