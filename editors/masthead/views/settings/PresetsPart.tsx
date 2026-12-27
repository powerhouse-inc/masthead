/** Sets of places, so that nobody chooses the same ones every week. */
import { useState } from "react";
import { channelTrouble } from "../../lib/places.js";
import type { Room } from "../../lib/room.js";
import { joined } from "../../lib/time.js";
import { settingBack } from "../../lib/setting-back.js";
import {
  useAct,
  useLatest,
  useReady,
  useRoom,
} from "../../lib/use-newsroom.js";
import { Button, ChannelMark, Dialog } from "../../ui/index.js";
import { Part } from "./Part.js";
import { PresetPanel } from "./PresetPanel.js";
import { presetSays, type Preset } from "./preset.js";
import { useMayChange } from "./use-may.js";

/** As in the gallery: black gets posts, red needs a person, blue is off. */
function markOf(channelId: string, room: Room) {
  if (channelTrouble(channelId, room) === null) return "on";
  return room.channel(channelId)?.enabled === false ? "off" : "trouble";
}

export function PresetsPart() {
  const room = useRoom();
  const mayChange = useMayChange();
  const [open, setOpen] = useState<Preset | "new" | null>(null);
  const [removing, setRemoving] = useState<Preset | null>(null);
  const { presets, slots } = room.publication;
  return (
    <Part
      id="presets"
      title="Presets"
      about="Where a post goes, chosen once. New post offers them, and a slot can start with one."
    >
      <ul className="border-b-[1.5px] border-mh-rule">
        {presets.map((preset) => {
          const { id, name, destinations } = preset;
          const users = slots.filter(({ presetId }) => presetId === id);
          return (
            <li
              key={id}
              className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t-[1.5px] border-mh-rule py-3"
            >
              <span className="mh-marks">
                {destinations.map(({ channelId }) => (
                  <ChannelMark
                    key={channelId}
                    moduleId={room.channel(channelId)?.moduleId ?? ""}
                    name={room.channelName(channelId)}
                    state={markOf(channelId, room)}
                  />
                ))}
              </span>
              <div className="min-w-60 flex-1">
                <h3 className="font-semibold wrap-anywhere">{name}</h3>
                <p className="text-mh-sm text-mh-ink-soft">
                  {presetSays(preset, room)}.
                  {users.length > 0 &&
                    ` In ${users.length === 1 ? "one slot" : `${users.length} slots`}.`}
                </p>
              </div>
              {mayChange && (
                <span className="flex gap-1">
                  <Button onClick={() => setOpen(preset)}>
                    Change<span className="sr-only"> {name}</span>
                  </Button>
                  <Button look="quiet" onClick={() => setRemoving(preset)}>
                    Remove<span className="sr-only"> {name}</span>
                  </Button>
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {presets.length === 0 && (
        <p>There are none yet. Make one for the places you use most.</p>
      )}
      {mayChange && (
        <div>
          <Button icon="plus" onClick={() => setOpen("new")}>
            New preset
          </Button>
        </div>
      )}
      {open !== null && (
        <PresetPanel
          preset={open === "new" ? null : open}
          onClose={() => setOpen(null)}
        />
      )}
      {removing && (
        <RemovePreset preset={removing} onClose={() => setRemoving(null)} />
      )}
    </Part>
  );
}

function RemovePreset({
  preset: { id, name, destinations },
  onClose,
}: {
  preset: Preset;
  onClose: () => void;
}) {
  const { actions } = useReady();
  const { publication } = useRoom();
  const latest = useLatest();
  const { act, isBusy } = useAct();
  const users = publication.slots.filter(({ presetId }) => presetId === id);
  const names = users.map(({ label, time }) => label ?? time);
  return (
    <Dialog title={`Remove “${name}”?`} onClose={onClose}>
      <div className="grid gap-4">
        <p>
          Posts keep the places they have.
          {users.length > 0 &&
            ` ${joined([...new Set(names)])} ${users.length === 1 ? "starts" : "start"} without places then, and whoever writes a post chooses them.`}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            look="solid"
            busy={isBusy}
            onClick={() =>
              void act(() => actions.removePreset(id), {
                done: `“${name}” is removed.`,
                // It comes back under a new id, so slots would stay without it.
                undo:
                  users.length === 0
                    ? settingBack({
                        latest,
                        isMine: ({ presets }) =>
                          presets.every((one) => one.name !== name),
                        stays: `Somebody has made another preset with the name “${name}” since, so this one stays away.`,
                        back: () => actions.savePreset({ name, destinations }),
                      })
                    : undefined,
              }).then(onClose)
            }
          >
            Remove it
          </Button>
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </div>
    </Dialog>
  );
}
