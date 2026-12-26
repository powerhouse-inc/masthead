/** One weekly slot, new or not. What it does to planned posts is in here, too. */
import { useMemo, useState, type FormEvent } from "react";
import { after, changes } from "../../lib/after.js";
import type { Slot } from "../../lib/newsroom.js";
import { joined } from "../../lib/time.js";
import { useAct, useReady, useRoom, wordsOf } from "../../lib/use-newsroom.js";
import { Button, Chip, Dialog, Field } from "../../ui/index.js";
import {
  SlotMoves,
  useMoveAll,
  useSlotMoves,
  type Choice,
} from "./SlotMoves.js";
import { dayName, slotName, taken, WEEKDAYS } from "./week.js";

export function SlotDialog({
  slot,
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
  const moveAll = useMoveAll();
  const [isMoving, setMoving] = useState(false);
  const [days, setDays] = useState([day]);
  const [time, setTime] = useState(slot?.time ?? "10:00");
  const [label, setLabel] = useState(slot?.label ?? "");
  const [presetId, setPresetId] = useState(slot?.presetId ?? "");
  const [isRemoving, setRemoving] = useState(false);
  const [choice, setChoice] = useState<Choice>("stay");
  const [error, setError] = useState<string | null>(null);

  const isSame = slot?.time === time && days[0] === slot.weekday;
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
        : changes.saveSlot({ id: slot.id, weekday: days[0], ...input }),
    );
  }, [ready, slot, isSame, isRemoving, days, input]);
  const found = useSlotMoves(end);

  const twice = taken(publication.slots, days, time, slot?.id);
  const why =
    days.length === 0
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
    setMoving(true);
    let moved = "";
    const answer = await act(
      async () => {
        const first = { ...input, weekday: days[0] };
        const saved = await actions.saveSlot(
          slot ? { id: slot.id, ...first } : first,
        );
        if (!saved.ok) return saved;
        for (const weekday of days.slice(1)) {
          const next = await actions.saveSlot({ ...input, weekday });
          if (!next.ok) return next;
        }
        if (choice === "along") moved = await moveAll(found.moves);
        return saved;
      },
      {
        done: () =>
          days.length > 1
            ? `${days.length} slots at ${time} are there now.`
            : `${slotName({ ...input, weekday: days[0] })}: saved.${moved}`,
        refused: (refusal) => setError(wordsOf(refusal)),
      },
    );
    setMoving(false);
    if (answer.ok) onClose();
  }

  if (slot && isRemoving) {
    return (
      <Dialog title="Remove this slot?" onClose={onClose}>
        <div className="grid gap-4">
          <p>
            {slotName(slot)} won’t come back every week any more.{" "}
            {found.lines.length === 0
              ? "No planned post is in it."
              : "Its planned posts still go out at the time they have:"}
          </p>
          <SlotMoves found={found} choice="stay" onChoose={setChoice} />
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
                    if (slot) setDays([weekday]);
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
            setTime(event.target.value);
            setError(null);
          }}
        />
        <Field
          label="What it is for (if you like)"
          placeholder="Long read"
          value={label}
          autoComplete="off"
          onChange={(event) => setLabel(event.target.value)}
        />
        <Field
          as="select"
          label="Where posts go"
          hint="A new post in this slot starts with these places. Planned posts keep theirs."
          value={presetId}
          onChange={(event) => setPresetId(event.target.value)}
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
            busy={isBusy || isMoving}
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
