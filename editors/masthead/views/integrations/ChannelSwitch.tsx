/** On and off for one channel. Asks first if a post would lose it. */
import { useState } from "react";
import type { Channel } from "../../lib/newsroom.js";
import { settingBack } from "../../lib/setting-back.js";
import { useAct, useLatest, useReady } from "../../lib/use-newsroom.js";
import { Switch } from "../../ui/index.js";
import { LeaveDialog, useLeaving } from "./LeaveDialog.js";
import { leavingOf } from "./leaving.js";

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
  const latest = useLatest();
  const { act, isBusy } = useAct();
  const [asks, setAsks] = useState(false);
  const { lines } = useLeaving(channel.id, "off");
  const { id, name, enabled } = channel;

  function set(isOn: boolean) {
    if (!isOn && lines.length > 0) return setAsks(true);
    void act(() => actions.setChannelEnabled(id, isOn), {
      done: `${name} is ${isOn ? "on" : "off"}.`,
      undo: isOn
        ? settingBack({
            latest,
            // Switching it off asks if a post would lose it, and Undo can't.
            isMine() {
              const now = latest();
              if (now.status !== "ready") return false;
              const at = Date.now() + now.offset;
              return leavingOf(now, id, "off", at).lines.length === 0;
            },
            stays: `Posts go to ${name} by now, so it stays on.`,
            back: () => actions.setChannelEnabled(id, false),
          })
        : () => actions.setChannelEnabled(id, true),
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
