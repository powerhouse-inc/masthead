/** The week on a phone: one day below the other. */
import { useEffect, useRef } from "react";
import { capital } from "../../lib/time.js";
import { useMinute, useRoom } from "../../lib/use-newsroom.js";
import type { Day } from "../../lib/weeks.js";
import { SpotView } from "./SpotView.js";
import { clockChange, type PageProps } from "./Week.js";

export function DayList({
  days,
  isLoaded,
  opened,
}: PageProps & {
  /** The day that somebody has chosen in the month. */
  opened: Day | null;
}) {
  const { times } = useRoom();
  const now = useMinute();
  const chosen = useRef<HTMLElement>(null);
  const isLater = opened !== null && opened > days[0].day;
  useEffect(() => {
    if (isLater) chosen.current?.scrollIntoView({ block: "start" });
  }, [isLater]);
  return (
    <div className="mh-days">
      {days.map((one) => {
        const { day, start, spots } = one;
        const name = times.dayName(start, now);
        const short = times.shortDay(start);
        const change = clockChange(one);
        return (
          <section
            key={day}
            ref={day === opened ? chosen : undefined}
            aria-label={capital(name)}
          >
            <h2>
              {capital(name)}
              {!name.startsWith(short) && <span>{short}</span>}
            </h2>
            {change && <p className="text-mh-sm text-mh-ink-soft">{change}</p>}
            {spots.length === 0 && (
              <p className="text-mh-sm text-mh-ink-soft">
                No slot on this day.
              </p>
            )}
            {spots.map((spot) => (
              <div key={spot.at} className="mh-days-spot">
                <span className="mh-days-time">{times.clockName(spot.at)}</span>
                <SpotView spot={spot} isLoaded={isLoaded} />
              </div>
            ))}
          </section>
        );
      })}
    </div>
  );
}
