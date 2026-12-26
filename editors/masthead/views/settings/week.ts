/** The weekly slots, day by day. */
import type { Slot } from "../../lib/newsroom.js";

export const WEEKDAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const;

/** The name of a weekday, of which 1 is Monday. */
export const dayName = (weekday: number): string =>
  WEEKDAYS.at(weekday - 1) ?? "";

export const weekOf = (slots: readonly Slot[]) =>
  WEEKDAYS.map((name, index) => ({
    weekday: index + 1,
    name,
    slots: slots
      .filter(({ weekday }) => weekday === index + 1)
      .toSorted((one, other) => one.time.localeCompare(other.time)),
  }));

/** `Tuesday, 10:00`, with its name in front if it has one. */
export const slotName = ({
  label,
  weekday,
  time,
}: Pick<Slot, "label" | "weekday" | "time">): string => {
  const when = `${dayName(weekday)}, ${time}`;
  return label ? `${label}, ${when}` : when;
};

/** The days on which there is a slot at this time already. */
export const taken = (
  slots: readonly Slot[],
  days: readonly number[],
  time: string,
  ownId?: string,
): string[] =>
  days
    .filter((day) =>
      slots.some(
        (slot) =>
          slot.id !== ownId && slot.weekday === day && slot.time === time,
      ),
    )
    .map(dayName);
