/** The places a publication posts to. Credentials are never in the document. */
import { ph } from "document-model";
import { lacksMainPlace } from "../../../shared/checks.js";
import { ConnectionState, publicationModel } from "../definition.js";
import {
  BlankName,
  BuiltInChannel,
  ChannelModuleFixed,
  ChannelNotFound,
  NotSetUp,
} from "../errors.js";
import { checkedName } from "./checks.js";
import { dropPreset } from "./presets.js";
import { assertSetUp } from "./settings.js";

function findChannel<T extends { id: string }>(channels: T[], id: string): T {
  const channel = channels.find((candidate) => candidate.id === id);
  if (channel === undefined) {
    throw new ChannelNotFound(`No channel has id ${id}.`);
  }
  return channel;
}

export const ChannelSettingInput = ph.input("ChannelSettingInput", {
  fields: {
    key: ph.String({ required: true }),
    value: ph.String({ required: true }),
  },
});

export const publicationChannels = publicationModel.module("channels", {
  operations: ({ global }) => ({
    saveChannel: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          moduleId: ph.String({ required: true }),
          name: ph.String({ required: true }),
          settings: ph.list(ph.ref(ChannelSettingInput, { required: true }), {
            description:
              "Non-secret values only. Never a token, key, password or webhook URL.",
          }),
        },
      }),
      errors: [NotSetUp, BlankName, ChannelModuleFixed, BuiltInChannel],
      reduce(state, input, { errors }) {
        assertSetUp(state);
        const name = checkedName(input.name);
        // Left out, the settings stay as they are; an empty list clears them.
        const settings = input.settings?.map(({ key, value }) => ({
          key,
          value,
        }));
        const channel = state.channels.find((other) => other.id === input.id);
        if (channel === undefined) {
          // "blog" under its own id always exists, so this is a second one.
          if (input.moduleId === "blog") {
            throw new errors.BuiltInChannel("There is one Blog channel.");
          }
          state.channels.push({
            id: input.id,
            moduleId: input.moduleId,
            name,
            enabled: true,
            connectionState: "DISCONNECTED",
            accountLabel: null,
            settings: settings ?? [],
          });
          return;
        }
        if (channel.moduleId !== input.moduleId) {
          throw new errors.ChannelModuleFixed(
            `Channel ${input.id} is a ${channel.moduleId} channel.`,
          );
        }
        channel.name = name;
        if (settings !== undefined) channel.settings = settings;
      },
    }),

    setChannelEnabled: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          enabled: ph.Boolean({ required: true }),
        },
      }),
      errors: [NotSetUp, ChannelNotFound],
      reduce(state, input) {
        assertSetUp(state);
        findChannel(state.channels, input.id).enabled = input.enabled;
      },
    }),

    setChannelConnection: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          state: ph.ref(ConnectionState, { required: true }),
          accountLabel: ph.String(),
        },
      }),
      errors: [NotSetUp, ChannelNotFound, BuiltInChannel],
      reduce(state, input, { errors }) {
        assertSetUp(state);
        if (input.id === "blog") {
          throw new errors.BuiltInChannel("The Blog needs no connection.");
        }
        const channel = findChannel(state.channels, input.id);
        channel.connectionState = input.state;
        if (input.state === "DISCONNECTED") channel.accountLabel = null;
        else if (input.accountLabel != null) {
          channel.accountLabel = input.accountLabel;
        }
      },
    }),

    removeChannel: global({
      input: ph.input({ fields: { id: ph.OID({ required: true }) } }),
      errors: [NotSetUp, ChannelNotFound, BuiltInChannel],
      reduce(state, input, { errors }) {
        assertSetUp(state);
        findChannel(state.channels, input.id);
        if (input.id === "blog") {
          throw new errors.BuiltInChannel("The Blog channel stays.");
        }
        state.channels = state.channels.filter(
          (channel) => channel.id !== input.id,
        );
        for (const preset of [...state.presets]) {
          const kept = preset.destinations.filter(
            (destination) => destination.channelId !== input.id,
          );
          if (kept.length === preset.destinations.length) continue;
          // A preset that no post could use any more goes, too.
          if (kept.length === 0 || lacksMainPlace(kept)) {
            dropPreset(state, preset.id);
          } else {
            preset.destinations = kept;
          }
        }
      },
    }),
  }),
});
