/** Keeps a combination for everybody. For admins. */
import { useState, type FormEvent } from "react";
import { can } from "../../../../lib/roles.js";
import type { PlaceChoice } from "../../lib/picking.js";
import { nameFor, presetIn } from "../../lib/presets.js";
import { samePreset, settingBack } from "../../lib/setting-back.js";
import {
  useAct,
  useLatest,
  useReady,
  useRoom,
  wordsOf,
} from "../../lib/use-newsroom.js";
import { Button, Field } from "../../ui/index.js";

export function SavePreset({
  places,
  onSaved,
}: {
  places: readonly PlaceChoice[];
  /** This part is gone then, and its card is there. */
  onSaved: () => void;
}) {
  const room = useRoom();
  const { actions } = useReady();
  const { act, isBusy } = useAct();
  const latest = useLatest();
  const [name, setName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [wasOpen, setWasOpen] = useState(false);
  if (places.length === 0 || presetIn(places, room)) return null;
  if (!can(room.me.role, "manageSlots", false)) {
    return (
      <p className="mt-3 text-mh-sm text-mh-ink-soft">
        If you need this one often, an admin can save it as a preset.
      </p>
    );
  }
  if (name === null) {
    return (
      <div className="mt-3">
        <Button
          autoFocus={wasOpen}
          onClick={() => {
            setWasOpen(true);
            setName(nameFor(places, room));
          }}
        >
          Save as a preset
        </Button>
      </div>
    );
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    const typed = (name ?? "").trim();
    if (typed === "") return setError("Give it a name.");
    const isTaken = room.publication.presets.some(
      (preset) => preset.name.toLowerCase() === typed.toLowerCase(),
    );
    if (isTaken) return setError("There is a preset with this name already.");
    const answer = await act(
      () => actions.savePreset({ name: typed, destinations: [...places] }),
      {
        done: `“${typed}” is a preset now, for everybody here.`,
        undo: (id) =>
          settingBack({
            latest,
            isMine: (now) =>
              samePreset(now, { id, name: typed, destinations: [...places] }),
            stays: `Somebody goes by “${typed}” already, so it stays.`,
            back: () => actions.removePreset(id),
          })(),
        refused: (refusal) => setError(wordsOf(refusal)),
      },
    );
    if (!answer.ok) return;
    setName(null);
    setWasOpen(false);
    onSaved();
  }
  return (
    <form
      className="mt-3 grid gap-2"
      noValidate
      onSubmit={(event) => void save(event)}
    >
      <Field
        label="Name of the preset"
        value={name}
        error={error}
        autoComplete="off"
        autoFocus
        onFocus={(event) => event.target.select()}
        onChange={(event) => {
          setName(event.target.value);
          setError(null);
        }}
      />
      <div className="flex gap-2">
        <Button look="solid" type="submit" busy={isBusy} busyLabel="Saving">
          Save
        </Button>
        <Button onClick={() => setName(null)}>Cancel</Button>
      </div>
    </form>
  );
}
