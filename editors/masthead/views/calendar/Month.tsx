/** The month in whole weeks. On a phone each day is a link to its week. */
import { can } from "../../../../lib/roles.js";
import {
  dayAndClock,
  isFree,
  type CalendarDay,
  type Spot,
} from "../../lib/calendar.js";
import { MONTHS } from "../../lib/period.js";
import { hrefOf } from "../../lib/place.js";
import { followingLook, planLook } from "../../lib/plan-look.js";
import { keyOf } from "../../lib/moving-slots.js";
import { capital } from "../../lib/time.js";
import { useMinute, useRoom } from "../../lib/use-newsroom.js";
import { useIsPhone } from "../../lib/use-width.js";
import { dayOfMonth, dayText, monthOf, type Day } from "../../lib/weeks.js";
import { DropZone, FollowTile, PostTile } from "../../ui/index.js";
import { EDITORS_GIVE } from "./FillSlot.js";
import type { PageProps } from "./Week.js";

export function Month({
  days,
  month,
}: PageProps & {
  /** Its first day. */
  month: Day;
}) {
  const { times } = useRoom();
  const isPhone = useIsPhone();
  const Cell = isPhone ? SmallDay : BigDay;
  const weeks = Array.from({ length: days.length / 7 }, (_, index) =>
    days.slice(index * 7, index * 7 + 7),
  );
  return (
    <div role="table" aria-label="Month" className="mh-month">
      <div role="row" className="contents">
        {days.slice(0, 7).map(({ day, start }) => (
          <div key={day} role="columnheader" className="mh-month-weekday">
            {times.weekday(start)}
          </div>
        ))}
      </div>
      {weeks.map((week) => (
        <div key={week[0].day} role="row" className="contents">
          {week.map((day) => (
            <Cell
              key={day.day}
              day={day}
              isOff={monthOf(day.day) !== monthOf(month)}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

interface CellProps {
  day: CalendarDay;
  /** Of the month before or after. */
  isOff: boolean;
}

function useDay({ day }: CalendarDay) {
  const { times } = useRoom();
  const today = times.day(useMinute());
  const date = dayOfMonth(day);
  return {
    date,
    /** `12 January`. */
    name: `${date} ${MONTHS[monthOf(day)]}`,
    current: day === today ? ("date" as const) : undefined,
    href: hrefOf("calendar", "week", dayText(day)),
  };
}

function BigDay({ day, isOff }: CellProps) {
  const { date, name, current, href } = useDay(day);
  return (
    <div
      role="cell"
      className="mh-month-day"
      aria-current={current}
      data-off={isOff || undefined}
    >
      <a href={href} aria-label={`${name}, open the week`}>
        {date}
      </a>
      {day.spots.map((spot) => (
        <MonthSpot key={spot.at} spot={spot} />
      ))}
    </div>
  );
}

function MonthSpot({ spot }: { spot: Spot }) {
  const { times, me } = useRoom();
  const now = useMinute();
  const hint = can(me.role, "schedule", false) ? "" : `. ${EDITORS_GIVE}`;
  const { at, slot, isPast, posts, missed, teasers } = spot;
  const clock = times.clockName(at);
  const content = (
    <>
      {posts.map((post) => (
        <PostTile key={post.id} post={post} size="s">
          <small>{clock}</small>
        </PostTile>
      ))}
      {missed.map((post) => (
        <PostTile key={`missed ${post.id}`} post={post} size="s">
          <small>{clock}, missed</small>
        </PostTile>
      ))}
      {teasers.map(({ post, channels, outBy }) => (
        <FollowTile
          key={`teasers ${post.id}`}
          post={post}
          channels={channels}
          outBy={outBy === null ? null : dayAndClock(outBy, at, times)}
          size="s"
          clock={clock}
        />
      ))}
      {slot && isFree(spot) && (
        <a
          className="mh-month-free"
          href={hrefOf("new", new Date(at).toISOString(), slot.id)}
          aria-label={`${capital(times.when(at, now))} is free. New post${hint}`}
          title={`${slot.label ?? "Free slot"}${hint}`}
          draggable={false}
        >
          {clock} free
        </a>
      )}
    </>
  );
  if (!slot) return <div className="mh-spot">{content}</div>;
  if (isPast && posts.length + missed.length + teasers.length === 0) {
    return null;
  }
  return (
    <DropZone target={keyOf(at)} className="mh-spot">
      {content}
    </DropZone>
  );
}

/** Lines instead of titles: how much there is, and how it stands. */
function SmallDay({ day, isOff }: CellProps) {
  const room = useRoom();
  const now = useMinute();
  const { date, name, current, href } = useDay(day);
  const bars = day.spots.flatMap((spot) => [
    ...[...spot.posts, ...spot.missed].map((post) => {
      const { tone, red, idea } = planLook(post.state, room, now);
      return { tone, red, idea };
    }),
    ...spot.teasers.map(({ post, channels }) => {
      const { tone, trouble } = followingLook(post.state, channels, room);
      return { tone, red: trouble !== null, idea: false };
    }),
    ...(isFree(spot) ? [{ tone: "free", red: false, idea: false }] : []),
  ]);
  const free = day.spots.filter(isFree).length;
  const posts = bars.length - free;
  const says = [
    posts === 0 ? "no posts" : posts === 1 ? "1 post" : `${posts} posts`,
    ...(free > 0 ? [`${free} free`] : []),
  ];
  return (
    <div
      role="cell"
      className="mh-month-day"
      aria-current={current}
      data-off={isOff || undefined}
    >
      <a href={href} aria-label={`${name}, ${says.join(", ")}. Open the week`}>
        {date}
      </a>
      {bars.map(({ tone, red, idea }, index) => (
        <i
          key={index}
          className="mh-bar-sign"
          data-tone={tone}
          data-red={red || undefined}
          data-idea={idea || undefined}
        />
      ))}
    </div>
  );
}
