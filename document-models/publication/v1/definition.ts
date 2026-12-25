/**
 * Version 1 of the Publication document model: its metadata, state types
 * and initial state. Codegen writes this file once and never regenerates it.
 *
 * A drive is a publication, and this document holds its settings, members,
 * weekly slots, presets and channels. The API checks who may change what; the
 * reducers hold the business rules. No credential is ever in here: a document
 * keeps its history.
 */
import { defineDocumentModel, ph } from "document-model";

export const Role = ph.enum("Role", {
  values: ["ADMIN", "EDITOR", "AUTHOR"],
});

export const ConnectionState = ph.enum("ConnectionState", {
  values: ["DISCONNECTED", "CONNECTED", "NEEDS_RECONNECT"],
});

export const DestinationRole = ph.enum("DestinationRole", {
  values: ["MAIN", "TEASER", "COPY", "POST"],
});

export const Member = ph.object("Member", {
  fields: {
    id: ph.OID({ required: true }),
    name: ph.String({ required: true }),
    role: ph.ref(Role, { required: true }),
    addedAt: ph.DateTime({ required: true }),
  },
});

export const FormerMember = ph.object("FormerMember", {
  fields: {
    id: ph.OID({ required: true }),
    /** The last one they had. */
    name: ph.String({ required: true }),
  },
});

export const Slot = ph.object("Slot", {
  fields: {
    id: ph.OID({ required: true }),
    /** 1 is Monday, 7 is Sunday. */
    weekday: ph.Int({ required: true }),
    /** HH:MM in the publication's time zone. */
    time: ph.String({ required: true }),
    label: ph.String(),
    presetId: ph.OID(),
  },
});

export const Destination = ph.object("Destination", {
  fields: {
    channelId: ph.OID({ required: true }),
    role: ph.ref(DestinationRole, { required: true }),
    /** For a teaser: how long after the main post it goes. */
    delayMinutes: ph.Int({ required: true }),
  },
});

export const Preset = ph.object("Preset", {
  fields: {
    id: ph.OID({ required: true }),
    name: ph.String({ required: true }),
    destinations: ph.list(ph.ref(Destination, { required: true }), {
      required: true,
    }),
  },
});

export const ChannelSetting = ph.object("ChannelSetting", {
  fields: {
    key: ph.String({ required: true }),
    value: ph.String({ required: true }),
  },
});

export const Channel = ph.object("Channel", {
  fields: {
    id: ph.OID({ required: true }),
    moduleId: ph.String({ required: true }),
    name: ph.String({ required: true }),
    enabled: ph.Boolean({ required: true }),
    connectionState: ph.ref(ConnectionState, { required: true }),
    accountLabel: ph.String(),
    settings: ph.list(ph.ref(ChannelSetting, { required: true }), {
      required: true,
      description:
        "Non-secret values only. Never a token, key, password or webhook URL.",
    }),
  },
});

export const publicationModel = defineDocumentModel({
  id: "masthead/publication",
  name: "Publication",
  description:
    "A publication's settings, members, weekly slots, presets and channels.",
  extension: ".mhpub",
  version: 1,
  author: {
    name: "masthead",
    website: null,
  },
  scopes: {
    global: {
      schema: ph.object("PublicationState", {
        fields: {
          /** The drive it was made for. In any other it doesn't count. */
          driveId: ph.PHID(),
          /** Null until the publication is set up. */
          name: ph.String(),
          tagline: ph.String(),
          slug: ph.String(),
          language: ph.String(),
          /** IANA name. The API checks it. */
          timezone: ph.String(),
          styleGuide: ph.String(),
          requiredApprovals: ph.Int({ required: true }),
          allowSelfApproval: ph.Boolean({ required: true }),
          textModel: ph.String(),
          imageModel: ph.String(),
          videoModel: ph.String(),
          monthlyBudgetUsd: ph.Float({ required: true }),
          members: ph.list(ph.ref(Member, { required: true }), {
            required: true,
          }),
          formerMembers: ph.list(ph.ref(FormerMember, { required: true }), {
            required: true,
            description:
              "Who was removed, so that old posts still show who wrote them.",
          }),
          slots: ph.list(ph.ref(Slot, { required: true }), {
            required: true,
          }),
          presets: ph.list(ph.ref(Preset, { required: true }), {
            required: true,
          }),
          channels: ph.list(ph.ref(Channel, { required: true }), {
            required: true,
          }),
        },
      }),
      initialValue: {
        driveId: null,
        name: null,
        tagline: null,
        slug: null,
        language: null,
        timezone: null,
        styleGuide: null,
        requiredApprovals: 1,
        allowSelfApproval: false,
        textModel: null,
        imageModel: null,
        videoModel: null,
        monthlyBudgetUsd: 20,
        members: [],
        formerMembers: [],
        slots: [],
        presets: [],
        channels: [],
      },
    },
  },
});
