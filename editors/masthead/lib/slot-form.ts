/**
 * What an open slot form shows. A colleague can change the slot meanwhile:
 * what nobody has typed over follows, so saving doesn't take their change back.
 */
import type { Slot } from "./newsroom.js";

export interface SlotFields {
  weekday: number;
  time: string;
  label: string;
  /** Empty for none. */
  presetId: string;
}

export const fieldsOf = (slot: Slot): SlotFields => ({
  weekday: slot.weekday,
  time: slot.time,
  label: slot.label ?? "",
  presetId: slot.presetId ?? "",
});

/** What is typed over the slot, after one more change. */
export function typedOver(
  typed: Partial<SlotFields>,
  now: Slot,
  change: Partial<SlotFields>,
): Partial<SlotFields> {
  const next = { ...typed, ...change };
  const slot = fieldsOf(now);
  for (const key of Object.keys(change) as (keyof SlotFields)[]) {
    if (next[key] === slot[key]) delete next[key];
  }
  return next;
}

export function slotForm(
  opened: Slot,
  now: Slot,
  typed: Partial<SlotFields>,
): { fields: SlotFields; isChanged: boolean } {
  const before = fieldsOf(opened);
  const slot = fieldsOf(now);
  const isChanged = (Object.keys(slot) as (keyof SlotFields)[]).some(
    (key) => slot[key] !== before[key],
  );
  return { fields: { ...slot, ...typed }, isChanged };
}
