import { useEffect, useState, type ReactNode } from "react";
import { can } from "../../../lib/roles.js";
import { adminsOf } from "../lib/room.js";
import { curly } from "../lib/time.js";
import { usePublishing } from "../lib/use-known.js";
import { useMinute, useReady, useRoom } from "../lib/use-newsroom.js";

/** Most of the time the answer is here before anybody could read that. */
const LONG = 1000;

function useIsLong(isOn: boolean): boolean {
  const [isLong, setLong] = useState(false);
  useEffect(() => {
    if (!isOn) return;
    const timer = setTimeout(() => setLong(true), LONG);
    return () => {
      clearTimeout(timer);
      setLong(false);
    };
  }, [isOn]);
  return isLong;
}

/** Reading goes on without a connection, changing things doesn't. */
export function Offline() {
  const { online, warning, asOf } = useReady();
  const room = useRoom();
  const { times, me } = room;
  // Every sentence about a time would be wrong without it.
  const publishing = usePublishing();
  const isAdmin = can(me.role, "manageMembers", false);
  const now = useMinute();
  const isLong = useIsLong(online && asOf !== undefined);
  const isToday = asOf !== undefined && times.day(asOf) === times.day(now);
  const time =
    asOf === undefined
      ? null
      : isToday
        ? times.clockName(asOf)
        : times.when(asOf, now);
  return (
    <div role="status">
      {!online ? (
        <Note>
          <b>Offline.{time !== null && ` As of ${time}.`}</b> You can go on
          reading and writing. What you write is saved once the connection is
          back, and until then nothing else can be changed.
        </Note>
      ) : (
        time !== null &&
        isLong && (
          <Note>
            <b>As of {time}.</b> Masthead is looking for news.
          </Note>
        )
      )}
      {publishing?.isOff && (
        <Note>
          {isAdmin ? (
            curly(publishing.troubles.join(" "))
          ) : (
            <>
              <b>Publishing is switched off,</b> so nothing goes out, whatever
              its slot says. Ask {adminsOf(room)}.
            </>
          )}
        </Note>
      )}
      {warning && <Note>{curly(warning)}</Note>}
    </div>
  );
}

const Note = ({ children }: { children: ReactNode }) => (
  <p className="border-l-4 border-mh-red bg-mh-red-wash px-[calc(var(--mh-gutter)-4px)] py-2.5">
    {children}
  </p>
);
