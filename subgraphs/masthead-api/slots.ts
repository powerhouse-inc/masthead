/** A publication's weekly slots, and the presets they can carry. */
import type {
  BaseSubgraph,
  SchemaBuilder,
  SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph } from "document-model";
import { randomUUID } from "node:crypto";
import { Publication } from "../../document-models/publication/index.js";
import {
  PresetNotFound,
  SlotNotFound,
} from "../../document-models/publication/v1/errors.js";
import { refusal } from "./errors.js";
import { requireSettled } from "./replans.js";
import { MastheadDestinationInput } from "./schema.js";
import { actions, asMember, CALL, change, DONE } from "./shared.js";
import { write } from "./writes.js";

/**
 * The id for something to save: a new one, or that of the one it replaces. It
 * must still exist, so saving a slot doesn't bring back a removed one.
 */
export function savedId(
  id: string | null | undefined,
  existing: { id: string }[],
  NotFound: typeof SlotNotFound | typeof PresetNotFound,
): string {
  if (id == null) return randomUUID();
  if (existing.some((one) => one.id === id)) return id;
  throw refusal(new NotFound());
}

export const slotEntries = <TSubgraph extends BaseSubgraph>(
  schema: SchemaBuilder<TSubgraph>,
): SubgraphSchemaEntry<TSubgraph>[] => [
  schema.mutation("mastheadSaveSlot", {
    description:
      "Adds a weekly slot, or replaces the one with the id. Returns its id.",
    args: {
      ...CALL,
      id: ph.OID(),
      weekday: ph.Int({
        required: true,
        description: "1 is Monday, 7 is Sunday.",
      }),
      time: ph.String({
        required: true,
        description: "HH:MM in the publication's time zone.",
      }),
      label: ph.String(),
      presetId: ph.OID(),
    },
    type: ph.OID({ required: true }),
    resolve: (call) =>
      asMember(call, "manageSlots", async ({ drive, publication }) => {
        requireSettled(drive.id);
        const { weekday, time, label, presetId } = call.args;
        const { slots } = publication.state.global;
        const id = savedId(call.args.id, slots, SlotNotFound);
        await write(call.request, Publication, publication, [
          actions.saveSlot({ id, weekday, time, label, presetId }),
        ]);
        return id;
      }),
  }),

  schema.mutation("mastheadRemoveSlot", {
    args: { ...CALL, id: ph.OID({ required: true }) },
    type: DONE,
    resolve: (call) =>
      change(call, "manageSlots", (_, driveId) => {
        requireSettled(driveId);
        return [actions.removeSlot({ id: call.args.id })];
      }),
  }),

  schema.mutation("mastheadSavePreset", {
    description:
      "Adds a saved set of destinations, or replaces the one with the id. Returns its id.",
    args: {
      ...CALL,
      id: ph.OID(),
      name: ph.String({ required: true }),
      destinations: ph.list(
        ph.ref(MastheadDestinationInput, { required: true }),
        { required: true },
      ),
    },
    type: ph.OID({ required: true }),
    resolve: (call) =>
      asMember(call, "manageSlots", async ({ publication }) => {
        const { name, destinations } = call.args;
        const { presets } = publication.state.global;
        const id = savedId(call.args.id, presets, PresetNotFound);
        await write(call.request, Publication, publication, [
          actions.savePreset({ id, name, destinations }),
        ]);
        return id;
      }),
  }),

  schema.mutation("mastheadRemovePreset", {
    description: "Removes a preset, also from the slots that carry it.",
    args: { ...CALL, id: ph.OID({ required: true }) },
    type: DONE,
    resolve: (call) =>
      change(call, "manageSlots", () => [
        actions.removePreset({ id: call.args.id }),
      ]),
  }),
];
