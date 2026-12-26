/** The week as a table: a column for each day, a row for each time in use. */
import { Fragment } from "react";
import { clocksOf, type CalendarDay } from "../../lib/calendar.js";
import { span } from "../../lib/time.js";
import { useMinute, useRoom } from "../../lib/use-newsroom.js";
import { SpotView } from "./SpotView.js";

export interface PageProps {
  days: readonly CalendarDay[];
  /** Whether the posts of these days are there. */
  isLoaded: boolean;
}

/** On the two days a year on which a day is longer or shorter. */
export const clockChange = ({ longer }: CalendarDay): string | null =>
  longer === 0
    ? null
    : `Clocks go ${longer < 0 ? "forward" : "back"} ${span(longer)}`;

export function Week({ days, isLoaded }: PageProps) {
  const { times } = useRoom();
  const now = useMinute();
  const today = times.day(now);
  const clocks = clocksOf(days, times);
  const isThisWeek = days.some(({ day }) => day === today);
  const time = times.clock(now);
  /** The line goes above the first row that is still to come today. */
  const next = isThisWeek ? clocks.findIndex((clock) => clock > time) : -1;
  const isAfterAll = isThisWeek && next === -1;

  return (
    <div role="table" aria-label="Week" className="mh-week">
      <div role="row" className="contents">
        <div role="columnheader" className="mh-week-day">
          <span className="sr-only">Time</span>
        </div>
        {days.map((day) => {
          const change = clockChange(day);
          return (
            <div
              key={day.day}
              role="columnheader"
              className="mh-week-day"
              aria-current={day.day === today ? "date" : undefined}
              data-past={day.day < today || undefined}
            >
              <span>{times.shortDay(day.start)}</span>
              {change && <small>{change}</small>}
            </div>
          );
        })}
      </div>
      {clocks.map((clock, row) => (
        <div key={clock} role="row" className="contents">
          <div
            role="rowheader"
            className="mh-week-time"
            data-now={row === next || undefined}
          >
            {row === next && <NowClock clock={time} />}
            {clock}
          </div>
          {days.map((day) => {
            const spots = day.spots.filter(
              ({ at }) => times.clock(at) === clock,
            );
            return (
              <div
                key={day.day}
                role="cell"
                className="mh-week-cell"
                data-now={row === next || undefined}
                data-today={day.day === today || undefined}
              >
                {spots.map((spot) => (
                  <Fragment key={spot.at}>
                    {times.isTwice(spot.at) && (
                      <small className="mh-spot-when">
                        {times.clockName(spot.at)}
                      </small>
                    )}
                    <SpotView spot={spot} isLoaded={isLoaded} isShort />
                  </Fragment>
                ))}
              </div>
            );
          })}
        </div>
      ))}
      {isAfterAll && (
        <div role="presentation" className="contents">
          <div className="mh-week-time" data-now data-end>
            <NowClock clock={time} />
          </div>
          {days.map(({ day }) => (
            <div
              key={day}
              className="mh-week-cell"
              data-now
              data-end
              data-today={day === today || undefined}
            />
          ))}
        </div>
      )}
    </div>
  );
}

const NowClock = ({ clock }: { clock: string }) => (
  <span className="mh-week-now">
    <span className="sr-only">Now it is </span>
    {clock}
    <span className="sr-only">. </span>
  </span>
);
