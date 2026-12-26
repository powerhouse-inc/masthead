/** On and off for one channel. Asks first if a post would lose it. */
import { useState } from "react";
import type { Channel } from "../../lib/newsroom.js";
import { useAct, useReady } from "../../lib/use-newsroom.js";
import { Switch } from "../../ui/index.js";
import { LeaveDialog, useLeaving } from "./LeaveDialog.js";

export function ChannelSwitch({
  channel,
  labelledBy,
  mayChange,
}: {
  channel: Channel;
  labelledBy: string;
  mayChange: boolean;
}) {
  const { actions } = useReady();
  const { act, isBusy } = useAct();
  const [asks, setAsks] = useState(false);
  const { lines } = useLeaving(channel.id, "off");
  const { id, name, enabled } = channel;

  function set(isOn: boolean) {
    if (!isOn && lines.length > 0) return setAsks(true);
    void act(() => actions.setChannelEnabled(id, isOn), {
      done: `${name} is ${isOn ? "on" : "off"}.`,
      undo: () => actions.setChannelEnabled(id, !isOn),
    });
  }
  return (
    <>
      <Switch
        isOn={enabled}
        labelledBy={labelledBy}
        disabled={!mayChange || isBusy}
        onChange={set}
      />
      {asks && (
        <LeaveDialog
          channel={channel}
          leaving="off"
          onClose={() => setAsks(false)}
        />
      )}
    </>
  );
}
