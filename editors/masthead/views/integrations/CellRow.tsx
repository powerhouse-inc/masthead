/** One place in the gallery, with its switch. */
import { useId } from "react";
import { can } from "../../../../lib/roles.js";
import { hrefOf } from "../../lib/place.js";
import { useRoom } from "../../lib/use-newsroom.js";
import { goTo } from "../../lib/use-place.js";
import { ChannelMark, Switch } from "../../ui/index.js";
import { ChannelSwitch } from "./ChannelSwitch.js";
import { standOf, takesOf, type Cell } from "./gallery.js";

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
          channel={channel}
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
