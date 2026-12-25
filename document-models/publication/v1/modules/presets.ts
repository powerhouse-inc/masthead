/** Saved sets of destinations. */
import { ph } from "document-model";
import { assertDestinations } from "../../../shared/checks.js";
import { DestinationRole, publicationModel } from "../definition.js";
import {
  BlankName,
  ChannelNotFound,
  DuplicateDestination,
  InvalidDelay,
  MainPlaceNeeded,
  NotSetUp,
  PresetNotFound,
  TwoMainPlaces,
} from "../errors.js";
import { checkedName } from "./checks.js";
import { assertSetUp } from "./settings.js";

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
        MainPlaceNeeded,
        InvalidDelay,
      ],
      reduce(state, input, { errors }) {
        assertSetUp(state);
        const name = checkedName(input.name);
        assertDestinations(input.destinations);
        for (const { channelId } of input.destinations) {
          if (!state.channels.some((channel) => channel.id === channelId)) {
            throw new errors.ChannelNotFound(`No channel has id ${channelId}.`);
          }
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
