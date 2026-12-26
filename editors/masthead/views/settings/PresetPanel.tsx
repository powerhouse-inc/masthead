/** Making a preset: a name, and what each channel gets, and when. */
import { delaysFor } from "../../lib/picking.js";
import { useMemo, useState, type FormEvent } from "react";
import { after, changes } from "../../lib/after.js";
import { delayText } from "../../lib/time.js";
import { useAct, useReady, useRoom, wordsOf } from "../../lib/use-newsroom.js";
import { Button, ChannelMark, Field, SidePanel } from "../../ui/index.js";
import {
  presetSays,
  ROLE_NAMES,
  rolesOf,
  withPlace,
  type Preset,
  type PresetPlace,
} from "./preset.js";

export function PresetPanel({
  preset,
  onClose,
}: {
  preset: Preset | null;
  onClose: () => void;
}) {
  const ready = useReady();
  const room = useRoom();
  const { act, isBusy } = useAct();
  const [name, setName] = useState(preset?.name ?? "");
  const [places, setPlaces] = useState<readonly PresetPlace[]>(
    preset?.destinations ?? [],
  );
  const [error, setError] = useState<string | null>(null);

  const why = useMemo(() => {
    if (places.length === 0) return "Choose at least one place.";
    if (name.trim() === "") return "Give it a name.";
    const input = { id: "tried", name, destinations: [...places] };
    const end = after(ready, changes.savePreset(input));
    return end.ok ? null : end.why;
  }, [ready, name, places]);

  function save(event: FormEvent) {
    event.preventDefault();
    if (why !== null) return;
    const saved = { name: name.trim(), destinations: [...places] };
    void act(
      () =>
        ready.actions.savePreset(preset ? { id: preset.id, ...saved } : saved),
      {
        done: `“${saved.name}” is saved.`,
        refused: (refusal) => setError(wordsOf(refusal)),
      },
    ).then(({ ok }) => ok && onClose());
  }

  const said = presetSays({ id: "", name, destinations: [...places] }, room);
  return (
    <SidePanel
      title={preset ? "Change the preset" : "A new preset"}
      onClose={onClose}
    >
      <form className="grid gap-5" noValidate onSubmit={save}>
        {preset && (
          <p>Posts that were started with it keep the places they have.</p>
        )}
        <Field
          label="Name"
          placeholder="Blog, teasers everywhere"
          value={name}
          autoComplete="off"
          onChange={(event) => {
            setName(event.target.value);
            setError(null);
          }}
        />
        <ul className="border-b-[1.5px] border-mh-rule">
          {room.publication.channels.map((channel) => (
            <PlaceLine
              key={channel.id}
              channelId={channel.id}
              place={places.find(({ channelId }) => channelId === channel.id)}
              onRole={(role) => setPlaces(withPlace(places, channel.id, role))}
              onDelay={(delayMinutes) =>
                setPlaces(
                  places.map((place) =>
                    place.channelId === channel.id
                      ? { ...place, delayMinutes }
                      : place,
                  ),
                )
              }
            />
          ))}
        </ul>
        {places.length > 0 && <p aria-live="polite">{said}.</p>}
        <p role="alert" className="font-semibold text-mh-red empty:-mt-5">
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
            Save the preset
          </Button>
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </SidePanel>
  );
}

function PlaceLine({
  channelId,
  place,
  onRole,
  onDelay,
}: {
  channelId: string;
  place: PresetPlace | undefined;
  onRole: (role: PresetPlace["role"] | null) => void;
  onDelay: (minutes: number) => void;
}) {
  const room = useRoom();
  const channel = room.channel(channelId);
  const roles = rolesOf(room.moduleOf(channelId));
  if (!channel || (roles.length === 0 && !place)) return null;
  const { name, moduleId, enabled } = channel;
  return (
    <li className="grid grid-cols-[24px_minmax(0,1fr)] items-center gap-x-3 gap-y-2 border-t-[1.5px] border-mh-rule py-2.5">
      <ChannelMark moduleId={moduleId} state={place ? "on" : "off"} />
      <span className="font-semibold wrap-anywhere">
        {name}
        {!enabled && (
          <span className="font-normal text-mh-ink-soft"> is off</span>
        )}
      </span>
      <div className="col-start-2 flex flex-wrap gap-2">
        <Field
          as="select"
          label={`What ${name} gets`}
          hideLabel
          value={place?.role ?? ""}
          onChange={(event) =>
            onRole(roles.find((role) => role === event.target.value) ?? null)
          }
        >
          <option value="">Nothing</option>
          {roles.map((role) => (
            <option key={role} value={role}>
              {ROLE_NAMES[role]}
            </option>
          ))}
        </Field>
        {place && place.role !== "MAIN" && (
          <Field
            as="select"
            label={`When ${name} gets it`}
            hideLabel
            value={place.delayMinutes}
            onChange={(event) => onDelay(Number(event.target.value))}
          >
            {delaysFor(place.delayMinutes).map((minutes) => (
              <option key={minutes} value={minutes}>
                {minutes === 0 ? "At once" : `After ${delayText(minutes)}`}
              </option>
            ))}
          </Field>
        )}
      </div>
    </li>
  );
}
