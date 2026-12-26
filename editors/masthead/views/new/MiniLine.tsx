/** A combination in small: what is on the line, and what stands beside it. */
import { Fragment } from "react";
import { mainIn, type PlaceChoice } from "../../lib/picking.js";
import { channelTrouble } from "../../lib/places.js";
import { useRoom } from "../../lib/use-newsroom.js";
import { ChannelMark } from "../../ui/index.js";

export function MiniLine({ places }: { places: readonly PlaceChoice[] }) {
  const room = useRoom();
  const main = mainIn(places);
  const linked = places.filter(
    ({ role }) => role === "TEASER" || role === "COPY",
  );
  const alone = places.filter(({ role }) => role === "POST");
  const mark = (channelId: string, isMain = false) => (
    <ChannelMark
      moduleId={room.channel(channelId)?.moduleId ?? channelId}
      size="s"
      state={
        channelTrouble(channelId, room) !== null
          ? "trouble"
          : isMain
            ? "on"
            : "off"
      }
    />
  );
  return (
    <span className="mh-mini" aria-hidden="true">
      {main && mark(main.channelId, true)}
      {linked.map(({ channelId, delayMinutes }, index) => (
        <Fragment key={channelId}>
          <i
            data-wide={
              delayMinutes !== linked.at(index - 1)?.delayMinutes ||
              index === 0 ||
              undefined
            }
          />
          {mark(channelId)}
        </Fragment>
      ))}
      {alone.map(({ channelId }, index) => (
        <Fragment key={channelId}>
          {(main || index > 0) && (
            <i data-gap={index === 0 ? "wide" : "small"} />
          )}
          {mark(channelId)}
        </Fragment>
      ))}
    </span>
  );
}
