/** The run sheet on every screen: 54 pixels, and always ticking. */
import { useMemo } from "react";
import { layLine } from "../lib/line.js";
import { hrefOf } from "../lib/place.js";
import type { RunItem } from "../lib/runsheet.js";
import { outSays } from "../lib/payoff.js";
import { placeTrouble } from "../lib/places.js";
import { titleOf } from "../lib/standing.js";
import { capital, DAY, HOUR, joined } from "../lib/time.js";
import { useRoom } from "../lib/use-newsroom.js";
import { useRun } from "../lib/use-run.js";
import {
  glideTo,
  rem,
  useIsPhone,
  useIsStill,
  useWidth,
} from "../lib/use-width.js";
import { Countdown } from "./Countdown.js";
import { liveLine } from "./live.js";

const BETWEEN = 208;
const WIDEST = 300;
/** Room for "5 more" at the right end. */
const MORE = 70;

/** Where the first post may stand, so that the clock has room. */
function clockWidth(isLong: boolean, isPhone: boolean) {
  if (isPhone) return isLong ? 160 : 110;
  return isLong ? 200 : 138;
}

export function Strip() {
  const { now, items, live, payoff } = useRun();
  const room = useRoom();
  const isPhone = useIsPhone();
  const [strip, width] = useWidth<HTMLDivElement>();
  const isStill = useIsStill(width);
  const moments = useMemo(() => items.map(({ at }) => at), [items]);
  const next = items.at(0);
  const left = next ? next.at - now : 0;
  const first = clockWidth(!live && left >= HOUR, isPhone);
  const lineWidth = isPhone ? width : width - MORE;
  const line =
    lineWidth > 0
      ? layLine(moments, {
          width: lineWidth,
          now,
          first,
          between: isPhone ? lineWidth : BETWEEN,
        })
      : null;
  const shown = line ? items.slice(0, line.places.length) : [];
  const more = items.length - shown.length;
  /** On a phone there is one post, so the piece says how much of a day is left. */
  const fuse =
    line &&
    (isPhone
      ? lineWidth * Math.min(1, Math.max(0, left) / DAY) ** 0.36
      : line.places[0]);

  return (
    <div
      ref={strip}
      role="region"
      aria-label="Run sheet"
      className="mh-strip"
      data-still={isStill || undefined}
    >
      <div className="mh-strip-track">
        {payoff ? (
          <>
            <span className="mh-clock" data-size="out">
              It’s out
            </span>
            <div
              className="mh-strip-item"
              style={{ ...glideTo(first), maxWidth: rem(width - first) }}
            >
              <a
                className="font-mh-head no-underline"
                dir="auto"
                href={hrefOf("post", payoff.post.id)}
              >
                <b>{titleOf(payoff.post)}</b>
              </a>
              <span>
                {outSays(payoff, room)}{" "}
                {payoff.out.url !== null && (
                  <a
                    className="mh-link"
                    href={payoff.out.url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Look at it
                  </a>
                )}
              </span>
            </div>
          </>
        ) : live ? (
          <>
            <Countdown left={0} />
            <a
              className="mh-strip-item"
              href={hrefOf("post", live.post.id)}
              style={{ ...glideTo(first), maxWidth: rem(width - first) }}
            >
              <b dir="auto">{titleOf(live.post)}</b>
              <span>{liveLine(live, room, now)}</span>
            </a>
          </>
        ) : next ? (
          <>
            <Countdown left={left} />
            {line &&
              shown.map((item, index) => (
                <StripItem
                  key={item.key}
                  item={item}
                  now={now}
                  isFirst={index === 0}
                  x={line.places[index]}
                  width={Math.min(
                    WIDEST,
                    (line.places.at(index + 1) ?? lineWidth) -
                      line.places[index],
                  )}
                />
              ))}
          </>
        ) : (
          <a className="mh-strip-item" data-plain href={hrefOf("calendar")}>
            <b>Nothing is planned</b>
            <span>Give a post a slot and it shows up here.</span>
          </a>
        )}
        {!live &&
          !payoff &&
          line &&
          shown.map(({ key, isSure }, index) => (
            <i
              key={key}
              className="mh-node mh-moves"
              data-sure={isSure || undefined}
              style={glideTo(line.places[index])}
            />
          ))}
        {!isPhone && !live && !payoff && more > 0 && (
          <a
            className="mh-link absolute top-0 right-0 bottom-2 grid place-items-center text-mh-sm"
            href={hrefOf("calendar")}
          >
            {more} more
          </a>
        )}
      </div>
      <div className="mh-line" />
      {fuse !== null && next && !live && !payoff && (
        <>
          <div className="mh-fuse" data-lead />
          <div
            className="mh-fuse mh-moves"
            style={{ transform: `scaleX(${fuse})` }}
          />
          <div className="mh-now" />
        </>
      )}
    </div>
  );
}

function StripItem({
  item: { post, at, kind, channels, isApproved, stuck },
  now,
  isFirst,
  x,
  width,
}: {
  item: RunItem;
  now: number;
  isFirst: boolean;
  x: number;
  width: number;
}) {
  const room = useRoom();
  const { times, channelName } = room;
  const title = titleOf(post);
  const isToday = times.day(at) === times.day(now);
  const day = isFirst || isToday ? "" : `${capital(times.dayName(at, now))}, `;
  const trouble =
    stuck.length > 0 ? placeTrouble(post.state, stuck[0], room) : null;
  const state = !isApproved
    ? "Not approved"
    : (trouble ?? (kind === "teaser" ? "Teaser, approved" : "Approved"));
  return (
    <a
      className="mh-strip-item mh-moves"
      href={hrefOf("post", post.id)}
      style={{ ...glideTo(x), width: rem(width) }}
    >
      <b dir="auto">
        {kind === "teaser"
          ? `${joined(channels.map(channelName))}: ${title}`
          : title}
      </b>
      <span>
        {day}
        {times.clock(at)}. {state}
      </span>
    </a>
  );
}
