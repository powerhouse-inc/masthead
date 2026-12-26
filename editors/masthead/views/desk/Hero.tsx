/** The run sheet at its largest: what goes out next, and all that follows. */
import { useLayoutEffect, useMemo, useRef } from "react";
import { needsSay } from "../../lib/drive-badge.js";
import { layLine } from "../../lib/line.js";
import { hrefOf } from "../../lib/place.js";
import { routeOf } from "../../lib/route.js";
import type { Live, RunItem } from "../../lib/runsheet.js";
import { placesOf, stuckPlaces } from "../../lib/places.js";
import { titleOf, turnOf } from "../../lib/standing.js";
import { capital } from "../../lib/time.js";
import { useMinute, useRoom } from "../../lib/use-newsroom.js";
import { useNeedCount } from "../../lib/use-need-count.js";
import { useRun } from "../../lib/use-run.js";
import { awaitsReviewBy } from "../../lib/waiting.js";
import {
  glideTo,
  useIsPhone,
  useIsStill,
  useWidth,
} from "../../lib/use-width.js";
import { Countdown } from "../../shell/Countdown.js";
import { liveWords, progressOf, teaserWords } from "../../shell/live.js";
import { useHeroShown } from "../../shell/hero-shown.js";
import { Button, ChannelMark, LinkButton } from "../../ui/index.js";
import { Hanging, HangingDown } from "./Hanging.js";
import { MoveMenu } from "./MoveMenu.js";
import { useReading } from "./open-rows.js";

/** The least space between two posts on the line. */
const BETWEEN = 206;

export function Hero() {
  const { now, items, live } = useRun();
  const isPhone = useIsPhone();
  const [rail, width] = useWidth<HTMLDivElement>();
  const isStill = useIsStill(width);
  const band = useRef<HTMLDivElement>(null);
  const setShown = useHeroShown();
  useLayoutEffect(() => {
    const element = band.current;
    if (!element) return;
    setShown(true);
    const observer = new IntersectionObserver(([entry]) =>
      setShown(entry.isIntersecting),
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
      setShown(false);
    };
  }, [setShown]);

  const moments = useMemo(() => items.map(({ at }) => at), [items]);
  const line =
    width > 0
      ? layLine(moments, { width, now, first: 0, between: BETWEEN })
      : null;
  const next = items.at(0);
  const shown = line ? items.slice(0, line.places.length) : [];

  return (
    <section aria-label="Run sheet" data-still={isStill || undefined}>
      <div ref={band} className="mh-hero mh-slab">
        <div className="mh-hero-top">
          {live ? (
            <LivePost live={live} />
          ) : next ? (
            <Next item={next} left={next.at - now} />
          ) : (
            <Nothing />
          )}
        </div>
        <div ref={rail} className="mh-rail" aria-hidden="true">
          <div className="mh-line" />
          {line && !isPhone && (
            <>
              <div
                className="mh-fuse mh-moves"
                style={{ transform: `scaleX(${line.places[0]})` }}
              />
              {shown.map(({ key, isSure }, index) => (
                <i
                  key={key}
                  className="mh-node mh-moves"
                  data-sure={isSure || undefined}
                  style={glideTo(line.places[index])}
                />
              ))}
              {shown.flatMap(({ key, later, isSure }) =>
                later.map((at) => (
                  <i
                    key={`${key} ${at}`}
                    className="mh-bead mh-moves"
                    data-sure={isSure || undefined}
                    style={glideTo(line.at(at))}
                  />
                )),
              )}
            </>
          )}
          {next && <div className="mh-now" />}
        </div>
      </div>
      {next &&
        (isPhone ? (
          <HangingDown items={items} />
        ) : (
          line && <Hanging items={shown} line={line} now={now} />
        ))}
    </section>
  );
}

function Next({ item, left }: { item: RunItem; left: number }) {
  const room = useRoom();
  const { want } = useReading();
  const { post, kind } = item;
  const needsMe = awaitsReviewBy(post.state, room.me.id, room.rules);
  return (
    <>
      <Countdown left={left} />
      <div className="mh-hero-text">
        <a className="mh-hero-title" dir="auto" href={hrefOf("post", post.id)}>
          {titleOf(post)}
        </a>
        <p>
          {kind === "teaser" ? (
            teaserWords(item, room)
          ) : (
            <PostLine item={item} />
          )}
        </p>
        <div className="mt-3.5 flex flex-wrap gap-2">
          {needsMe ? (
            <Button look="solid" onClick={() => want(post.id)}>
              Read and approve
            </Button>
          ) : (
            <LinkButton look="solid" href={hrefOf("post", post.id)}>
              Open the post
            </LinkButton>
          )}
          {kind === "post" && <MoveMenu post={post} />}
        </div>
        <ToNeeds />
      </div>
    </>
  );
}

/** On a phone, what needs somebody begins below the fold. */
function ToNeeds() {
  const isPhone = useIsPhone();
  const count = useNeedCount();
  if (!isPhone || count === 0) return null;
  return (
    <p className="mt-3.5!">
      <button
        type="button"
        className="mh-link min-h-9"
        onClick={() => {
          const headline = document.getElementById("mh-needs");
          headline?.scrollIntoView({ block: "start" });
          headline?.focus({ preventScroll: true });
        }}
      >
        {needsSay(count)}
      </button>
    </p>
  );
}

/** Where the next post goes, and whether it does. */
function PostLine({ item: { post, at } }: { item: RunItem }) {
  const room = useRoom();
  const now = useMinute();
  const { times } = room;
  const isToday = times.day(at) === times.day(now);
  return (
    <>
      {!isToday && `${capital(times.dayName(at, now))}. `}
      {routeOf(post.state, at, room)} {turnOf(post.state, room)}
    </>
  );
}

function LivePost({ live }: { live: Live }) {
  const room = useRoom();
  const { now } = useRun();
  const { post } = live;
  const { state } = post;
  const stuck = stuckPlaces(state, room);
  return (
    <>
      <Countdown left={0} />
      <div className="mh-hero-text">
        <a className="mh-hero-title" dir="auto" href={hrefOf("post", post.id)}>
          {titleOf(post)}
        </a>
        <p>{liveWords(live, room, now)}</p>
        <ul
          className="mt-3.5 flex flex-wrap gap-x-4.5 gap-y-2 font-semibold"
          aria-live="polite"
        >
          {placesOf(state).map((place) => {
            const isSent = state.deliveries.some(
              ({ channelId, status }) =>
                channelId === place.channelId && status === "SENT",
            );
            return (
              <li key={place.channelId} className="flex items-center gap-2">
                <ChannelMark
                  moduleId={
                    room.channel(place.channelId)?.moduleId ?? place.channelId
                  }
                  state={
                    stuck.includes(place.channelId)
                      ? "trouble"
                      : isSent
                        ? "on"
                        : "off"
                  }
                />
                {progressOf(place, state, room, now)}
              </li>
            );
          })}
        </ul>
      </div>
    </>
  );
}

const Nothing = () => (
  <div className="mh-hero-text pt-5!">
    <h2 className="mh-hero-title">Nothing is planned</h2>
    <p>Give a post a slot and the countdown to it starts here.</p>
    <div className="mt-3.5 flex flex-wrap gap-2">
      <LinkButton look="solid" href={hrefOf("new")}>
        New post
      </LinkButton>
      <LinkButton href={hrefOf("calendar")}>Open the calendar</LinkButton>
    </div>
  </div>
);
