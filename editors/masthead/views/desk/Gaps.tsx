/** The next two weeks at a glance, and what could fill their gaps. */
import { useMemo, useRef, useState } from "react";
import {
  GAP_DAYS,
  gapsIn,
  type Cell,
  type Gaps as FoundGaps,
} from "../../lib/gaps.js";
import { hrefOf } from "../../lib/place.js";
import {
  placeTrouble,
  goesOut,
  isApproved,
  stuckPlaces,
  titleOf,
} from "../../lib/standing.js";
import { capital } from "../../lib/time.js";
import { useFocusKeeper } from "../../lib/use-focus-keeper.js";
import { useMinute, useReady, useRoom } from "../../lib/use-newsroom.js";
import { isCalm } from "../../lib/use-place.js";
import { EmptyState, Icon, LinkButton } from "../../ui/index.js";
import { can } from "../../../../lib/roles.js";
import { GapRow } from "./GapRow.js";

/** So many gaps are listed at first. */
const FEW = 5;

const headline = (free: number) =>
  free === 0
    ? `No gaps in the next ${GAP_DAYS} days`
    : `${free} free ${free === 1 ? "slot" : "slots"} in the next ${GAP_DAYS} days`;

export function Gaps() {
  const { posts } = useReady();
  const room = useRoom();
  const now = useMinute();
  const [showsAll, setShowsAll] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const gaps = useMemo(() => gapsIn(posts, room, now), [posts, room, now]);
  const { free } = gaps;
  const title = useRef<HTMLHeadingElement>(null);
  const part = useFocusKeeper(title);
  const listed = showsAll ? free : free.slice(0, FEW);
  const hasSlots = room.publication.slots.length > 0;

  /** From a square to the row that fills it. */
  function show(at: number) {
    setShowsAll((all) => all || !listed.some((gap) => gap.at === at));
    // The row may have to be drawn first.
    requestAnimationFrame(() => {
      const row = list.current?.querySelector(`[data-at="${at}"]`);
      row?.scrollIntoView({
        block: "center",
        behavior: isCalm() ? "auto" : "smooth",
      });
      row
        ?.querySelector<HTMLElement>("button, a")
        ?.focus({ preventScroll: true });
    });
  }

  return (
    <section ref={part} aria-labelledby="mh-gaps">
      <h2
        ref={title}
        id="mh-gaps"
        tabIndex={-1}
        className="mh-hl text-mh-h-lg outline-none"
      >
        {hasSlots ? headline(free.length) : "No slots yet"}
      </h2>
      {hasSlots ? (
        <>
          {!can(room.me.role, "schedule", false) && (
            <p className="mt-1 text-mh-ink-soft">
              Write something that fits. An editor gives it the slot.
            </p>
          )}
          <Days gaps={gaps} onPick={show} />
          <Legend />
          {free.length === 0 && (
            <EmptyState
              action={
                <LinkButton href={hrefOf("calendar")}>
                  Open the calendar
                </LinkButton>
              }
            >
              Every slot has a post. Slots come back every week, so new gaps
              appear as the days move on.
            </EmptyState>
          )}
          <ul ref={list} className="mt-4">
            {listed.map((gap) => (
              <GapRow key={gap.at} gap={gap} />
            ))}
          </ul>
          {free.length > FEW && (
            <button
              type="button"
              className="mh-link mt-3"
              aria-expanded={showsAll}
              onClick={() => setShowsAll(!showsAll)}
            >
              {showsAll ? "Show fewer" : `Show ${free.length - FEW} more`}
            </button>
          )}
        </>
      ) : (
        <NoSlots />
      )}
    </section>
  );
}

function NoSlots() {
  const { me } = useRoom();
  const maySet = can(me.role, "manageSlots", false);
  return (
    <div className="mt-3">
      <EmptyState
        action={
          maySet && (
            <LinkButton look="solid" href={hrefOf("settings", "slots")}>
              Set the first slot
            </LinkButton>
          )
        }
      >
        A slot is a time that comes back every week, such as Tuesday at 10:00,
        and that a post can take. With slots you see here where the plan has
        gaps.{!maySet && " An admin of the publication sets them."}
      </EmptyState>
    </div>
  );
}

function Days({
  gaps: { days },
  onPick,
}: {
  gaps: FoundGaps;
  onPick: (at: number) => void;
}) {
  const { times } = useRoom();
  return (
    <ol className="my-4 grid grid-cols-14 border-b-3 border-mh-ink mh-phone:grid-cols-7! mh-phone:gap-y-2.5!">
      {days.map(({ at, cells }, index) => (
        <li
          key={at}
          className="flex flex-col items-center justify-end gap-1 pb-2 text-center"
        >
          <span className="flex min-h-13 flex-col items-center justify-end gap-1 mh-phone:min-h-6.5! mh-phone:flex-row! mh-phone:items-end!">
            {cells.map((cell) => (
              <Square key={cell.at} cell={cell} onPick={onPick} />
            ))}
          </span>
          <span className="mb-0.5 text-mh-xs leading-tight text-mh-ink-soft">
            {times.weekday(at)}
            <b
              className={`block text-mh-md font-semibold ${index === 0 ? "rounded-mh-page bg-mh-ink px-1.25 text-mh-on-ink" : "text-mh-ink"}`}
            >
              {times.dayOfMonth(at)}
            </b>
          </span>
        </li>
      ))}
    </ol>
  );
}

function Square({
  cell: { at, post, isFree },
  onPick,
}: {
  cell: Cell;
  onPick: (at: number) => void;
}) {
  const room = useRoom();
  const now = useMinute();
  const when = capital(room.times.when(at, now));
  if (post) {
    const isBlack =
      isApproved(post.state, room.rules) ||
      post.state.status === "PUBLISHING" ||
      post.state.status === "PUBLISHED";
    const label = `${when}: ${titleOf(post)}`;
    const [stuck] = stuckPlaces(post.state, room);
    const isHeld = isBlack && !goesOut(post.state, room) && Boolean(stuck);
    const state = isHeld
      ? `approved, but held up: ${placeTrouble(post.state, stuck, room)}`
      : isBlack
        ? "approved"
        : "not approved yet";
    return (
      <a
        className="mh-square"
        data-kind={isBlack ? "ink" : "pencil"}
        href={hrefOf("post", post.id)}
        data-held={isHeld || undefined}
        title={`${label}, ${state}`}
        aria-label={`${label}, ${state}`}
      />
    );
  }
  if (!isFree) return null;
  return (
    <button
      type="button"
      className="mh-square"
      data-kind="free"
      title={`${when} is free`}
      aria-label={`${when} is free. Show what could fill it`}
      onClick={() => onPick(at)}
    >
      <Icon name="plus" />
    </button>
  );
}

const Legend = () => (
  <ul
    aria-label="What the squares mean"
    className="flex flex-wrap gap-x-4 gap-y-1.5 text-mh-xs text-mh-ink-soft"
  >
    {(
      [
        ["ink", "Approved"],
        ["pencil", "Not approved yet"],
        ["free", "Free"],
      ] as const
    ).map(([kind, name]) => (
      <li key={kind} className="flex items-center gap-1.5">
        <i className="mh-square" data-kind={kind} data-size="s" />
        {name}
      </li>
    ))}
  </ul>
);
