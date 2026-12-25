/** The places that can't be chosen now, why, and how to get them. */
import { Fragment, memo } from "react";
import { can } from "../../../../lib/roles.js";
import { NOT_YET } from "../../lib/not-yet.js";
import { hrefOf } from "../../lib/place.js";
import type { PlaceChoice } from "../../lib/picking.js";
import { notReady } from "../../lib/not-ready.js";
import { adminsOf } from "../../lib/room.js";
import { joined } from "../../lib/time.js";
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
  const later = joined(NOT_YET.map(({ name }) => name));
  return (
    <section
      aria-labelledby="mh-not-ready"
      className="mt-8 border-t-[1.5px] border-mh-rule pt-4"
    >
      <h2 id="mh-not-ready" className="mh-label">
        Not ready to post
      </h2>
      {stuck.length > 0 && (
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
      )}
      <p className="text-mh-sm text-mh-ink-soft">
        {more.length > 0 && (
          <>
            {mayConnect ? "Connect " : "Not connected: "}
            {more.map(({ id, name }, index) => (
              <Fragment key={id}>
                {index > 0 &&
                  (index < more.length - 1
                    ? ", "
                    : mayConnect
                      ? " or "
                      : " and ")}
                {mayConnect ? (
                  <a className="mh-link" href={hrefOf("integrations", id)}>
                    {name}
                  </a>
                ) : (
                  name
                )}
              </Fragment>
            ))}
            {mayConnect ? ". " : `. ${adminsOf(room)} can connect them. `}
          </>
        )}
        Not available yet: {later}.
      </p>
    </section>
  );
});
