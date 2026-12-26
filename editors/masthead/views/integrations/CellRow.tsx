/** One place in the gallery, with its switch. */
import { useId, useState } from "react";
import { can } from "../../../../lib/roles.js";
import { hrefOf } from "../../lib/place.js";
import { useAct, useReady, useRoom } from "../../lib/use-newsroom.js";
import { goTo } from "../../lib/use-place.js";
import { ChannelMark, Switch } from "../../ui/index.js";
import { standOf, takesOf, type Cell } from "./gallery.js";
import { LeaveDialog, useLeaving } from "./LeaveDialog.js";

export function CellRow({ cell }: { cell: Cell }) {
  const { module, channel, moduleId, name, key } = cell;
  const room = useRoom();
  const mayChange = can(room.me.role, "manageChannels", false);
  const { text, mark } = standOf(cell, room);
  const label = useId();
  const href = hrefOf("integrations", key);
  return (
    <li className="mh-cell">
      <ChannelMark moduleId={moduleId} state={mark} size="l" />
      <div className="min-w-0">
        <h3
          id={label}
          className="text-mh-lg leading-tight font-semibold wrap-anywhere"
        >
          {module ? <a href={href}>{name}</a> : name}
        </h3>
        <p
          className={`text-mh-sm leading-snug wrap-anywhere ${mark === "trouble" ? "font-semibold text-mh-red" : mark === "on" ? "" : "text-mh-ink-soft"}`}
        >
          {text}
        </p>
        {module && (
          <p className="text-mh-xs leading-snug text-mh-ink-soft">
            {takesOf(module)}
          </p>
        )}
      </div>
      {channel ? (
        <ChannelSwitch
          key={channel.id}
          cell={{ ...cell, channel }}
          labelledBy={label}
          mayChange={mayChange}
        />
      ) : (
        <Switch
          isOn={false}
          labelledBy={label}
          disabled={!module || !mayChange}
          onChange={() => goTo(href)}
        />
      )}
    </li>
  );
}

function ChannelSwitch({
  cell: { channel },
  labelledBy,
  mayChange,
}: {
  cell: Required<Pick<Cell, "channel">>;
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
