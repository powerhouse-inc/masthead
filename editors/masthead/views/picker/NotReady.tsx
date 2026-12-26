/** The places that can't be chosen now, why, and how to get them. */
import { memo } from "react";
import { can } from "../../../../lib/roles.js";
import { NOT_YET, NOT_YET_TEXT } from "../../lib/not-yet.js";
import { hrefOf } from "../../lib/place.js";
import type { PlaceChoice } from "../../lib/picking.js";
import { notReady } from "../../lib/not-ready.js";
import { adminsOf } from "../../lib/room.js";
import { useReady, useRoom } from "../../lib/use-newsroom.js";
import { ChannelMark, LinkButton } from "../../ui/index.js";

export const NotReady = memo(function NotReady({
  places,
}: {
  places: readonly PlaceChoice[];
}) {
  const { modules } = useReady();
  const room = useRoom();
  const { stuck, more } = notReady(places, room, modules);
  const mayConnect = can(room.me.role, "manageChannels", false);
  if (stuck.length === 0 && more.length === 0) return null;
  return (
    <section
      aria-label="Places that can’t be chosen yet"
      className="mt-8 border-t-[1.5px] border-mh-rule pt-4"
    >
      {stuck.length > 0 && (
        <>
          <h2 className="mh-label">Not ready to post</h2>
          <ul className="mb-3">
            {stuck.map(({ channelId, moduleId, name, why, toDo }) => (
              <li
                key={channelId}
                className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5"
              >
                <ChannelMark moduleId={moduleId} state="trouble" />
                <b className="font-semibold">{name}</b>
                <span className="text-mh-sm font-semibold text-mh-red">
                  {why}
                </span>
                {mayConnect && toDo !== null && (
                  <span className="ml-auto">
                    <LinkButton
                      href={hrefOf("integrations", channelId)}
                      aria-label={`${toDo}: ${name}`}
                    >
                      {toDo}
                    </LinkButton>
                  </span>
                )}
                {!mayConnect && (
                  <span className="ml-auto text-mh-sm text-mh-ink-soft">
                    Ask {adminsOf(room)}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      <details className="mh-more">
        <summary>
          {mayConnect ? "Connect more places" : "More places"} ({more.length})
        </summary>
        {!mayConnect && more.length > 0 && (
          <p className="mt-2 text-mh-sm text-mh-ink-soft">
            {adminsOf(room)} can connect them.
          </p>
        )}
        <ul className="mh-more-list">
          {more.map(({ id, name }) => (
            <li key={id}>
              {mayConnect ? (
                <a href={hrefOf("integrations", id)}>
                  <ChannelMark moduleId={id} size="s" />
                  {name}
                </a>
              ) : (
                <span>
                  <ChannelMark moduleId={id} size="s" />
                  {name}
                </span>
              )}
            </li>
          ))}
          {NOT_YET.map(({ moduleId, name }) => (
            <li key={moduleId}>
              <span className="text-mh-ink-soft">
                <ChannelMark moduleId={moduleId} size="s" />
                <span>
                  {name}
                  <small className="block text-mh-xs">{NOT_YET_TEXT}</small>
                </span>
              </span>
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
});
