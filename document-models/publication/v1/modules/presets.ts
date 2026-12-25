/** Saved sets of destinations. */
import { ph } from "document-model";
import { DestinationRole, publicationModel } from "../definition.js";
import {
  BlankName,
  ChannelNotFound,
  DuplicateDestination,
  InvalidDelay,
  NotSetUp,
  PresetNotFound,
  TwoMainPlaces,
} from "../errors.js";
import { checkedName } from "./checks.js";
import { assertSetUp } from "./settings.js";

/** 7 days. */
const MAX_DELAY_MINUTES = 10080;

export const DestinationInput = ph.input("DestinationInput", {
  fields: {
    channelId: ph.OID({ required: true }),
    role: ph.ref(DestinationRole, { required: true }),
    delayMinutes: ph.Int({ required: true }),
  },
});

export const publicationPresets = publicationModel.module("presets", {
  operations: ({ global }) => ({
    savePreset: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          name: ph.String({ required: true }),
          destinations: ph.list(ph.ref(DestinationInput, { required: true }), {
            required: true,
          }),
        },
      }),
      errors: [
        NotSetUp,
        BlankName,
        ChannelNotFound,
        DuplicateDestination,
        TwoMainPlaces,
        InvalidDelay,
      ],
      reduce(state, input, { errors }) {
        assertSetUp(state);
        const name = checkedName(input.name);
        const seen = new Set<string>();
        for (const { channelId, delayMinutes } of input.destinations) {
          if (
            !Number.isInteger(delayMinutes) ||
            delayMinutes < 0 ||
            delayMinutes > MAX_DELAY_MINUTES
          ) {
            throw new errors.InvalidDelay(
              `A delay can't be ${delayMinutes} minutes.`,
            );
          }
          if (!state.channels.some((channel) => channel.id === channelId)) {
            throw new errors.ChannelNotFound(`No channel has id ${channelId}.`);
          }
          if (seen.has(channelId)) {
            throw new errors.DuplicateDestination(
              `Channel ${channelId} is named twice.`,
            );
          }
          seen.add(channelId);
        }
        if (input.destinations.filter((d) => d.role === "MAIN").length > 1) {
          throw new errors.TwoMainPlaces("A post has one main place.");
        }
        const preset = {
          id: input.id,
          name,
          destinations: input.destinations.map((destination) => ({
            channelId: destination.channelId,
            role: destination.role,
            delayMinutes: destination.delayMinutes,
          })),
        };
        const index = state.presets.findIndex((other) => other.id === input.id);
        if (index === -1) state.presets.push(preset);
        else state.presets[index] = preset;
      },
    }),

    removePreset: global({
      input: ph.input({ fields: { id: ph.OID({ required: true }) } }),
      errors: [NotSetUp, PresetNotFound],
      reduce(state, input, { errors }) {
        assertSetUp(state);
        const index = state.presets.findIndex(
          (preset) => preset.id === input.id,
        );
        if (index === -1) {
          throw new errors.PresetNotFound(`No preset has id ${input.id}.`);
        }
        state.presets.splice(index, 1);
        for (const slot of state.slots) {
          if (slot.presetId === input.id) slot.presetId = null;
        }
      },
    }),
  }),
});
