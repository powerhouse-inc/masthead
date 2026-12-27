/** The weekly slots: a column for each day, and a press to add or change one. */
import { useEffect, useRef, useState } from "react";
import { isNowhere } from "../../lib/focus.js";
import type { Slot } from "../../lib/newsroom.js";
import { useRoom } from "../../lib/use-newsroom.js";
import { Button, IconButton } from "../../ui/index.js";
import { Part } from "./Part.js";
import { SlotDialog } from "./SlotDialog.js";
import { useMayChange } from "./use-may.js";
import { weekOf } from "./week.js";

/** A slot to change, or the day that a new one starts from. */
type Open = { slot: Slot } | { day: number };

export function SlotsPart() {
  const { publication, times } = useRoom();
  const mayChange = useMayChange();
  const [open, setOpen] = useState<Open | null>(null);
  const { slots } = publication;
  // The button for the first slot goes with it.
  const week = useRef<HTMLOListElement>(null);
  const isEmpty = slots.length === 0;
  const wasEmpty = useRef(isEmpty);
  useEffect(() => {
    if (wasEmpty.current && !isEmpty && open === null) {
      wasEmpty.current = isEmpty;
      const card = week.current?.querySelector<HTMLElement>(".mh-slotcard");
      if (isNowhere()) (card ?? week.current)?.focus();
    }
  }, [isEmpty, open]);
  return (
    <Part
      id="slots"
      title="Slots"
      about={`When posts go out, week after week, on the clock of ${times.city}. Posts take the next free one, and the desk shows the gaps.`}
    >
      <ol ref={week} tabIndex={-1} className="mh-slotweek outline-none">
        {weekOf(slots).map(({ weekday, name, slots: all }) => (
          <li key={weekday} data-free={all.length === 0 || undefined}>
            <h3 className="text-mh-sm font-semibold">{name}</h3>
            <div className="mh-slotweek-day">
              {all.map((slot) => (
                <SlotCard
                  key={slot.id}
                  slot={slot}
                  onOpen={mayChange ? () => setOpen({ slot }) : undefined}
                />
              ))}
              {mayChange && (
                <IconButton
                  icon="plus"
                  label={`Add a slot on ${name}`}
                  onClick={() => setOpen({ day: weekday })}
                />
              )}
            </div>
          </li>
        ))}
      </ol>
      {slots.length === 0 && (
        <p>
          There are no slots yet. Start with one or two a week that you can
          keep.
        </p>
      )}
      {mayChange && slots.length === 0 && (
        <div>
          <Button look="solid" icon="plus" onClick={() => setOpen({ day: 2 })}>
            Add a slot
          </Button>
        </div>
      )}
      {open && (
        <SlotDialog
          slot={"slot" in open ? open.slot : null}
          day={"day" in open ? open.day : open.slot.weekday}
          onClose={() => setOpen(null)}
        />
      )}
    </Part>
  );
}

function SlotCard({
  slot: { time, label, presetId },
  onOpen,
}: {
  slot: Slot;
  onOpen?: () => void;
}) {
  const { publication } = useRoom();
  const preset = publication.presets.find(({ id }) => id === presetId);
  const inside = (
    <>
      <b className="block font-mh-head text-mh-h-md leading-none font-normal">
        {time}
      </b>
      {label && (
        <span className="mt-1 block text-mh-sm leading-tight wrap-anywhere">
          {label}
        </span>
      )}
      {preset && (
        <span className="mt-0.5 block text-mh-xs leading-tight text-mh-ink-soft wrap-anywhere">
          {preset.name}
        </span>
      )}
    </>
  );
  return onOpen ? (
    <button type="button" className="mh-slotcard" onClick={onOpen}>
      {inside}
    </button>
  ) : (
    <div className="mh-slotcard">{inside}</div>
  );
}
