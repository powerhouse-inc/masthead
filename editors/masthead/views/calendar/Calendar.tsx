/** The plan by week and by month. Posts are moved here, from slot to slot. */
import { useMemo, useState } from "react";
import {
  daysOf,
  freeSlotsIn,
  outlookOf,
  withoutSlot,
} from "../../lib/calendar.js";
import {
  hrefOfPeriod,
  isPresent,
  periodIn,
  periodWith,
  type Period,
} from "../../lib/period.js";
import type { Place } from "../../lib/place.js";
import { timeOf } from "../../lib/moving-slots.js";
import { useMinute, useReady, useRoom } from "../../lib/use-newsroom.js";
import { useOlder } from "../../lib/use-older.js";
import { turnTo } from "../../lib/use-place.js";
import { useIsPhone } from "../../lib/use-width.js";
import { dayIn, firstWeekday, startOf } from "../../lib/weeks.js";
import { Moving, TabPanel } from "../../ui/index.js";
import { ExampleWeek } from "../Example.js";
import { NoSlots } from "../NoSlots.js";
import { CalendarHead, NAME } from "./CalendarHead.js";
import { DayList } from "./DayList.js";
import { Month } from "./Month.js";
import { Spare } from "./Spare.js";
import { useSlotMoves } from "./use-slot-moves.js";
import { Week } from "./Week.js";

/** Which way the page has just been turned, for how it comes in. */
function useWay({ kind, start }: Period): "on" | "back" | undefined {
  const [shown, setShown] = useState<{
    kind: Period["kind"];
    start: number;
    way?: "on" | "back";
  }>({ kind, start });
  if (shown.kind !== kind) setShown({ kind, start });
  else if (shown.start !== start) {
    setShown({ kind, start, way: start > shown.start ? "on" : "back" });
  }
  return shown.way;
}

export function Calendar({ place }: { place: Place }) {
  const { posts } = useReady();
  const room = useRoom();
  const now = useMinute();
  const isPhone = useIsPhone();
  const { times, publication } = room;
  const today = times.day(now);
  const first = firstWeekday(publication.language, publication.timezone);
  const period = useMemo(
    () => periodIn(place, today, first),
    [place, today, first],
  );
  const { kind, start, from } = period;
  const days = useMemo(
    () => daysOf(posts, room, now, period),
    [posts, room, now, period],
  );
  const spare = useMemo(
    () => withoutSlot(posts, room, now),
    [posts, room, now],
  );
  const nextFree = useMemo(
    () => freeSlotsIn(posts, room, now, periodWith(period, { by: 1 })),
    [posts, room, now, period],
  );
  const older = useOlder(startOf(times, from));
  const rules = useSlotMoves();
  const way = useWay(period);

  const show = (next: Period) => {
    if (next !== period) turnTo(hrefOfPeriod(next, today));
  };
  function onAim(key: string) {
    const at = timeOf(key);
    if (at === null) return;
    // A month on a phone has no room for places to drop on.
    const week = isPhone ? periodWith(period, { kind: "week" }, today) : period;
    show(periodWith(week, { day: times.day(at) }));
  }

  const isEmpty =
    publication.slots.length === 0 &&
    days.every(({ spots }) => spots.length === 0);
  const page = { days, isLoaded: older.isHere };
  return (
    <Moving
      rules={rules}
      onAim={onAim}
      keys="Left and right choose a slot, up and down a week. Enter drops it."
      hint={`Let go over a slot. Hold it at the left or right edge for another ${kind}.`}
    >
      <div className="mh-calendar">
        <CalendarHead
          period={period}
          isPresent={isPresent(period, today)}
          outlook={outlookOf(days, room)}
          older={older}
          nextFree={nextFree}
          spare={isPhone ? spare.length : 0}
          onShow={show}
        />
        <div className="mh-calendar-body">
          <Spare posts={spare} />
          <div className="min-w-0">
            <TabPanel name={NAME} selected={kind}>
              <div key={`${kind} ${start}`} className="mh-page" data-way={way}>
                {isEmpty ? (
                  <>
                    <NoSlots />
                    <ExampleWeek />
                  </>
                ) : kind === "month" ? (
                  <Month {...page} month={start} />
                ) : isPhone ? (
                  <DayList {...page} opened={dayIn(place.detail ?? "")} />
                ) : (
                  <Week {...page} />
                )}
              </div>
            </TabPanel>
          </div>
        </div>
      </div>
    </Moving>
  );
}
