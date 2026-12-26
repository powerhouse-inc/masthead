/** One weekly slot, new or not. What it does to planned posts is in here, too. */
import { useMemo, useState, type FormEvent } from "react";
import { after, changes } from "../../lib/after.js";
import type { Slot } from "../../lib/newsroom.js";
import { slotForm, typedOver, type SlotFields } from "../../lib/slot-form.js";
import { joined } from "../../lib/time.js";
import { useAct, useReady, useRoom, wordsOf } from "../../lib/use-newsroom.js";
import { Button, Chip, Dialog, Field } from "../../ui/index.js";
import {
  movedSays,
  SlotMoves,
  useSlotMoves,
  type Choice,
} from "./SlotMoves.js";
import { dayName, slotName, taken, WEEKDAYS } from "./week.js";

const NEW: SlotFields = {
  weekday: 1,
  time: "10:00",
  label: "",
  presetId: "",
};

export function SlotDialog({
  slot: opened,
  day,
  onClose,
}: {
  slot: Slot | null;
  day: number;
  onClose: () => void;
}) {
  const ready = useReady();
  const { publication } = useRoom();
  const { act, isBusy } = useAct();
  // As it is now: a colleague may change it while the form is open.
  const current =
    opened && publication.slots.find(({ id }) => id === opened.id);
  const slot = current ?? opened;
  const [typed, setTyped] = useState<Partial<SlotFields>>({});
  const form = opened && slot ? slotForm(opened, slot, typed) : null;
  const fields = form?.fields ?? { ...NEW, ...typed };
  const [newDays, setDays] = useState([day]);
  const { time, label, presetId } = fields;
  const days = slot ? [fields.weekday] : newDays;
  const type = (change: Partial<SlotFields>) =>
    setTyped((before) =>
      slot ? typedOver(before, slot, change) : { ...before, ...change },
    );
  const [isRemoving, setRemoving] = useState(false);
  const [choice, setChoice] = useState<Choice>("stay");
  const [error, setError] = useState<string | null>(null);

  const [weekday] = days;
  const isSame = slot?.time === time && weekday === slot.weekday;
  const input = useMemo(
    () => ({
      time,
      label: label.trim() || null,
      presetId: presetId || null,
    }),
    [time, label, presetId],
  );
  const end = useMemo(() => {
    if (slot === null || (isSame && !isRemoving)) return null;
    return after(
      ready,
      isRemoving
        ? changes.removeSlot({ id: slot.id })
        : changes.saveSlot({ id: slot.id, weekday, ...input }),
    );
  }, [ready, slot, isSame, isRemoving, weekday, input]);
  const found = useSlotMoves(end);

  const twice = taken(publication.slots, days, time, slot?.id);
  const isGone = opened !== null && !current;
  const why = isGone
    ? "Somebody has removed this slot meanwhile."
    : days.length === 0
      ? "Choose a day."
      : time === ""
        ? "Enter a time."
        : twice.length > 0
          ? `There is a slot at ${time} on ${joined(twice)} already.`
          : null;

  async function save(event: FormEvent) {
    event.preventDefault();
    if (why !== null) return;
    const { actions } = ready;
    const first = { ...input, weekday: days[0] };
    const isAlong = slot && choice === "along" && found.canMove > 0;
    const answer = await act<unknown>(
      async () => {
        if (isAlong) {
          const change = { slot: { id: slot.id, ...first } };
          return actions.replan(change, found.seen);
        }
        const saved = await actions.saveSlot(
          slot ? { id: slot.id, ...first } : first,
        );
        if (!saved.ok) return saved;
        for (const weekday of days.slice(1)) {
          const next = await actions.saveSlot({ ...input, weekday });
          if (!next.ok) return next;
        }
        return saved;
      },
      {
        done: () =>
          days.length > 1
            ? `${days.length} slots at ${time} are there now.`
            : `${slotName(first)}: saved.${movedSays(found, choice)}`,
        refused: (refusal) => setError(wordsOf(refusal)),
      },
    );
    if (answer.ok) onClose();
  }

  if (slot && isRemoving) {
    return (
      <Dialog title="Remove this slot?" onClose={onClose}>
        <div className="grid gap-4">
          <p>
            {slotName(slot)} won’t come back every week any more.{" "}
            {found.stay.length === 0
              ? "No planned post is in it."
              : "Its planned posts still go out at the time they have:"}
          </p>
          <SlotMoves found={found} choice="stay" />
          <p role="alert" className="font-semibold text-mh-red empty:-mt-4">
            {error}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              look="solid"
              busy={isBusy}
              onClick={() =>
                void act(() => ready.actions.removeSlot(slot.id), {
                  done: `${slotName(slot)} is removed.`,
                  refused: (refusal) => setError(wordsOf(refusal)),
                }).then(({ ok }) => ok && onClose())
              }
            >
              Remove it
            </Button>
            <Button onClick={() => setRemoving(false)}>Back</Button>
          </div>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog title={slot ? "Change the slot" : "A new slot"} onClose={onClose}>
      <form
        className="grid gap-4"
        noValidate
        onSubmit={(event) => void save(event)}
      >
        <p role="status" className="font-semibold empty:-mt-4">
          {!isBusy && slot && form?.isChanged
            ? `Somebody has changed this slot while you had it open. It is now ${slotName(slot)}. The form shows that, except for what you have changed yourself.`
            : null}
        </p>
        <fieldset>
          <legend className="mh-label">
            {slot ? "On which day" : "On which days"}
          </legend>
          <div className="flex flex-wrap gap-1.5">
            {WEEKDAYS.map((name, index) => {
              const weekday = index + 1;
              const isOn = days.includes(weekday);
              return (
                <Chip
                  key={name}
                  isOn={isOn}
                  onClick={() => {
                    setError(null);
                    if (slot) type({ weekday });
                    else if (isOn)
                      setDays(days.filter((other) => other !== weekday));
                    else
                      setDays(
                        [...days, weekday].sort((one, other) => one - other),
                      );
                  }}
                >
                  {name.slice(0, 3)}
                  <span className="sr-only">{dayName(weekday).slice(3)}</span>
                </Chip>
              );
            })}
          </div>
        </fieldset>
        <Field
          label="Time"
          type="time"
          value={time}
          onChange={(event) => {
            type({ time: event.target.value });
            setError(null);
          }}
        />
        <Field
          label="What it is for (if you like)"
          placeholder="Long read"
          value={label}
          autoComplete="off"
          onChange={(event) => type({ label: event.target.value })}
        />
        <Field
          as="select"
          label="Where posts go"
          hint="A new post in this slot starts with these places. Planned posts keep theirs."
          value={presetId}
          onChange={(event) => type({ presetId: event.target.value })}
        >
          <option value="">Whoever writes it chooses</option>
          {publication.presets.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </Field>
        <SlotMoves found={found} choice={choice} onChoose={setChoice} />
        <p role="alert" className="font-semibold text-mh-red empty:-mt-4">
          {error}
        </p>
        <div className="flex flex-wrap items-start gap-2">
          <Button
            look="solid"
            type="submit"
            busy={isBusy}
            busyLabel="Saving"
            why={why}
          >
            {slot
              ? "Save"
              : days.length > 1
                ? `Add ${days.length} slots`
                : "Add the slot"}
          </Button>
          {slot && <Button onClick={() => setRemoving(true)}>Remove</Button>}
          <Button look="quiet" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
