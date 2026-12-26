/** Before a channel gets nothing any more: what that does, and to which posts. */
import { useMemo } from "react";
import { after, changes } from "../../lib/after.js";
import { placesLost, presetsLost } from "../../lib/consequences.js";
import type { Channel } from "../../lib/newsroom.js";
import { inSentence } from "../../lib/places.js";
import { joined } from "../../lib/time.js";
import {
  useAct,
  useMinute,
  useReady,
  useRoom,
} from "../../lib/use-newsroom.js";
import { Button, ChannelMark, Dialog } from "../../ui/index.js";
import { Affected, postCount } from "../Affected.js";

export type Leaving = "off" | "disconnect" | "remove";
/** `rekey`: it needs a new sign-in until new keys work. */
type Losing = Leaving | "rekey";

const stepFor = (leaving: Losing, id: string) =>
  leaving === "off"
    ? changes.setChannelEnabled({ id, enabled: false })
    : leaving === "disconnect"
      ? changes.setChannelConnection({ id, state: "DISCONNECTED" })
      : leaving === "rekey"
        ? changes.setChannelConnection({ id, state: "NEEDS_RECONNECT" })
        : changes.removeChannel({ id });

/** What leaving does to posts and presets, or why it isn't possible. */
export function useLeaving(channelId: string, leaving: Losing) {
  const ready = useReady();
  const room = useRoom();
  const now = useMinute();
  return useMemo(() => {
    const end = after(ready, stepFor(leaving, channelId));
    if (!end.ok) return { why: end.why, lines: [], presets: [] };
    return {
      why: null,
      lines: placesLost(ready.posts, room, end.room, channelId, now),
      presets: presetsLost(room, end.room),
    };
  }, [ready, room, channelId, leaving, now]);
}

const WORDS: Record<
  Leaving,
  { title: string; does: string; press: string; done: string }
> = {
  off: {
    title: "Switch NAME off?",
    does: "It gets nothing until you switch it on again. Its connection stays.",
    press: "Switch it off",
    done: "NAME is off.",
  },
  disconnect: {
    title: "Disconnect NAME?",
    does: "Masthead deletes its keys. To use it again, you connect it with new ones. What is published stays where it is.",
    press: "Disconnect it",
    done: "NAME is disconnected, and its keys are deleted.",
  },
  remove: {
    title: "Remove NAME?",
    does: "The channel goes for good, and its keys with it. Posts that go there keep an empty place until somebody takes it out. What is published stays where it is.",
    press: "Remove it",
    done: "NAME is removed.",
  },
};

const OFF_FOR: Partial<Record<string, string>> = {
  blog: "It gets nothing new until you switch it on again. What is on the blog stays there.",
  handoff: "Nobody is asked to publish there until you switch it on again.",
};

export function LeaveDialog({
  channel: { id, name, moduleId },
  leaving,
  onClose,
  onDone,
}: {
  channel: Channel;
  leaving: Leaving;
  onClose: () => void;
  onDone?: () => void;
}) {
  const { actions } = useReady();
  const room = useRoom();
  const { act, isBusy } = useAct();
  const { lines, presets, why } = useLeaving(id, leaving);
  const { title, does, press, done } = WORDS[leaving];
  const kind = room.moduleOf(id)?.delivery.kind ?? "";
  const named = (text: string) => text.replace("NAME", name);

  async function leave() {
    const task = () =>
      leaving === "off"
        ? actions.setChannelEnabled(id, false)
        : leaving === "disconnect"
          ? actions.disconnectChannel(id)
          : actions.removeChannel(id);
    const undo =
      leaving === "off" ? () => actions.setChannelEnabled(id, true) : undefined;
    const answer = await act(task, { done: named(done), undo });
    // A toast can't be read well behind a dialog.
    onClose();
    if (answer.ok) onDone?.();
  }

  const gone = presets.filter(({ disappears }) => disappears);
  const smaller = presets.filter(({ disappears }) => !disappears);
  const quoted = (all: typeof presets) =>
    joined(all.map((preset) => `“${preset.name}”`));
  return (
    <Dialog
      title={named(title)}
      start={<ChannelMark moduleId={moduleId} size="l" />}
      onClose={onClose}
    >
      <div className="grid gap-4">
        <p>{(leaving === "off" ? OFF_FOR[kind] : undefined) ?? does}</p>
        {lines.length > 0 ? (
          <div className="grid gap-2">
            <p className="font-semibold">
              {postCount(lines.length)} {lines.length === 1 ? "is" : "are"}{" "}
              meant for {inSentence(id, room)}:
            </p>
            <Affected lines={lines} />
          </div>
        ) : (
          <p>No post that is still to come goes there.</p>
        )}
        {gone.length > 0 && (
          <p>
            {quoted(gone)} {gone.length === 1 ? "goes" : "go"} as well, because{" "}
            {gone.length === 1 ? "this preset has" : "these presets have"}{" "}
            nowhere to start from without it.
          </p>
        )}
        {smaller.length > 0 && (
          <p>
            {quoted(smaller)}{" "}
            {smaller.length === 1 ? "loses this place." : "lose this place."}
          </p>
        )}
        <div className="flex flex-wrap items-start gap-2">
          <Button
            look="solid"
            busy={isBusy}
            why={why}
            onClick={() => void leave()}
          >
            {press}
          </Button>
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </div>
    </Dialog>
  );
}
