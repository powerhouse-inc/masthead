/** The weekly times a post can fill. */
import { ph } from "document-model";
import { publicationModel } from "../definition.js";
import {
  InvalidTime,
  NotSetUp,
  PresetNotFound,
  SlotNotFound,
} from "../errors.js";
import { assertSetUp } from "./settings.js";

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export const publicationSlots = publicationModel.module("slots", {
  operations: ({ global }) => ({
    saveSlot: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          weekday: ph.Int({ required: true }),
          time: ph.String({ required: true }),
          label: ph.String(),
          presetId: ph.OID(),
        },
      }),
      errors: [NotSetUp, InvalidTime, PresetNotFound],
      reduce(state, input, { errors }) {
        assertSetUp(state);
        const { id, weekday, time } = input;
        const presetId = input.presetId ?? null;
        if (
          !Number.isInteger(weekday) ||
          weekday < 1 ||
          weekday > 7 ||
          !TIME.test(time)
        ) {
          throw new errors.InvalidTime(`No time ${time} on day ${weekday}.`);
        }
        if (
          presetId !== null &&
          !state.presets.some((preset) => preset.id === presetId)
        ) {
          throw new errors.PresetNotFound(`No preset has id ${presetId}.`);
        }
        const slot = {
          id,
          weekday,
          time,
          label: input.label ?? null,
          presetId,
        };
        const index = state.slots.findIndex((other) => other.id === id);
        if (index === -1) state.slots.push(slot);
        else state.slots[index] = slot;
      },
    }),

    removeSlot: global({
      input: ph.input({ fields: { id: ph.OID({ required: true }) } }),
      errors: [NotSetUp, SlotNotFound],
      reduce(state, input, { errors }) {
        assertSetUp(state);
        const index = state.slots.findIndex((slot) => slot.id === input.id);
        if (index === -1) {
          throw new errors.SlotNotFound(`No slot has id ${input.id}.`);
        }
        state.slots.splice(index, 1);
      },
    }),
  }),
});
