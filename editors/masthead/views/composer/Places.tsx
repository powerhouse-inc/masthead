/** Where the post goes: a tab per place, on the line from the main one. */
import {
  memo,
  useEffect,
  useRef,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import type { Problem } from "../../../../lib/compose.js";
import type { Delivery, PostDoc } from "../../lib/newsroom.js";
import { channelStands, placesOf } from "../../lib/places.js";
import { delayText } from "../../lib/time.js";
import type { WhatIsNew } from "../../lib/what-is-new.js";
import { isMarked } from "../../lib/ink.js";
import { isOfPost } from "../../lib/now.js";
import { useRoom } from "../../lib/use-newsroom.js";
import { ChannelMark } from "../../ui/index.js";
import { spotOf } from "./advice.js";
import type { Length } from "./limits.js";

const DIGITS = new Intl.NumberFormat("en-GB");
const inDigits = (count: number) => DIGITS.format(count);

export const lengthSays = ({ count, max, unit }: Length): string =>
  max === null
    ? `${inDigits(count)} ${count === 1 ? "word" : "words"}`
    : `${inDigits(count)} of ${inDigits(max)}${unit === "bytes" ? " bytes" : ""}`;

/** The shortest words for what is in the way. */
const SHORT: Partial<Record<Problem["code"], string>> = {
  "role-not-offered": "Another role",
  "main-without-link": "Gives no link",
  "no-text": "No text yet",
  "title-missing": "No title yet",
  "address-missing": "No address yet",
  "title-too-long": "Title too long",
  "title-signs": "Change the title",
  "link-missing": "No link in it",
  "link-not-filled": "Take {link} out",
  "link-not-clickable": "Take {link} out",
  "image-address": "Check an image",
  "media-missing": "Needs an image",
  "alt-missing": "Describe the image",
  "alt-too-long": "Description too long",
};

/** Once it is on its way, that matters more than its length. */
const OUT: Partial<
  Record<Delivery["status"], { text: string; isBad?: boolean }>
> = {
  SENT: { text: "Posted" },
  SENDING: { text: "Going out" },
  SKIPPED: { text: "Left out" },
  FAILED: { text: "Not posted", isBad: true },
  UNCLEAR: { text: "Look if it is there", isBad: true },
  NEEDS_ACTION: { text: "Waits for a person", isBad: true },
  NEEDS_APPROVAL: { text: "Needs an approval", isBad: true },
};

/** The channel comes first: without it, nothing of the rest matters. */
function stateOf(
  found: readonly Problem[],
  length: Length | undefined,
  /** What is the matter with its channel. */
  stands: string | null,
) {
  const stop = found.find(({ level }) => level === "stop");
  if (stop?.code.startsWith("channel-") && stands !== null) {
    return { text: stands, isBad: true };
  }
  const text = length ? lengthSays(length) : "";
  if (!stop) return { text, isBad: false };
  if (stop.code === "too-long") return { text, isBad: true };
  // Nobody has done anything wrong before they have started.
  const isEmpty = stop.code === "no-text" || isOfPost(stop.code);
  const fallback =
    spotOf(stop) === "media" ? "Change the file" : "Has to change";
  return { text: SHORT[stop.code] ?? fallback, isBad: !isEmpty };
}

export const Places = memo(function Places({
  post,
  selected,
  onSelect,
  problems,
  lengths,
  news,
  children,
}: {
  post: PostDoc;
  selected: string | null;
  onSelect: (channelId: string) => void;
  problems: readonly Problem[];
  lengths: ReadonlyMap<string, Length>;
  news: WhatIsNew;
  /** The button that adds one. */
  children: ReactNode;
}) {
  const room = useRoom();
  const list = useRef<HTMLDivElement>(null);
  const places = placesOf(post.state);
  const hasMain = places.some(({ role }) => role === "MAIN");
  const { status } = post.state;
  const isApproved = status === "APPROVED";
  const isBlue = (channelId: string) =>
    isMarked(post.state) && news.places.has(channelId);
  /** How many words are new there, where others are approved. */
  const newWords = (channelId: string) =>
    news.isFirst
      ? 0
      : news.parts
          .filter((part) => part.channelId === channelId)
          .reduce((sum, part) => sum + part.newWords, 0);

  useEffect(() => {
    const tab = list.current?.querySelector('[aria-selected="true"]');
    const row = list.current;
    if (!row || !(tab instanceof HTMLElement)) return;
    // Only along the line: the page itself stays where it is.
    const left = tab.offsetLeft - row.offsetLeft;
    const right = left + tab.offsetWidth;
    if (left < row.scrollLeft) row.scrollTo({ left: left - 40 });
    else if (right > row.scrollLeft + row.clientWidth) {
      row.scrollTo({ left: right - row.clientWidth + 40 });
    }
  }, [selected]);

  function onKeyDown(event: KeyboardEvent) {
    if (!(event.target instanceof Element)) return;
    if (event.target.role !== "tab") return;
    const index = places.findIndex(({ channelId }) => channelId === selected);
    const next: Record<string, number> = {
      ArrowRight: (index + 1) % places.length,
      ArrowLeft: index - 1,
      Home: 0,
      End: -1,
    };
    const place = event.key in next ? places.at(next[event.key]) : undefined;
    if (!place) return;
    event.preventDefault();
    onSelect(place.channelId);
    document.getElementById(tabId(place.channelId))?.focus();
  }

  return (
    <div ref={list} className="mh-places" onKeyDown={onKeyDown}>
      <div role="tablist" aria-label="Where it goes" className="contents">
        {places.map(({ channelId, role, delayMinutes }, index) => {
          const found = problems.filter((one) => one.channelId === channelId);
          const { text, isBad } = stateOf(
            found,
            lengths.get(channelId),
            channelStands(channelId, room),
          );
          const before = places.at(index - 1);
          const isSame =
            index > 0 &&
            before?.role !== "MAIN" &&
            before?.delayMinutes === delayMinutes;
          const delivery = post.state.deliveries.find(
            (one) => one.channelId === channelId,
          );
          const gone = delivery && OUT[delivery.status];
          const isTrouble = delivery
            ? gone?.isBad
            : found.some(
                (one) => one.level === "stop" && spotOf(one) === "place",
              );
          const isOn = delivery ? delivery.status === "SENT" : isApproved;
          const isNew = !delivery && isBlue(channelId);
          const count = isNew ? newWords(channelId) : 0;
          return (
            <div key={channelId} role="presentation" className="contents">
              {index > 0 && (
                <span
                  className="mh-delay"
                  data-same={isSame || delayMinutes === 0 || undefined}
                  data-apart={!hasMain || role === "POST" || undefined}
                  aria-hidden="true"
                >
                  {hasMain &&
                    role !== "POST" &&
                    !isSame &&
                    delayMinutes > 0 && <span>{delayText(delayMinutes)}</span>}
                </span>
              )}
              <button
                type="button"
                role="tab"
                id={tabId(channelId)}
                aria-selected={channelId === selected}
                aria-controls="mh-cx-panel"
                data-new={isNew || undefined}
                tabIndex={channelId === selected ? 0 : -1}
                onClick={() => onSelect(channelId)}
              >
                <ChannelMark
                  moduleId={room.channel(channelId)?.moduleId ?? "gone"}
                  state={isTrouble ? "trouble" : isOn ? "on" : "off"}
                />
                <span>
                  <b>{room.channelName(channelId)}</b>
                  <small data-bad={(gone ? gone.isBad : isBad) || undefined}>
                    {count > 0 && <em>{count} new</em>}
                    {isNew && count === 0 && (
                      <em className={news.isFirst ? "sr-only" : ""}>
                        {news.isFirst ? "Not approved" : "changed"}
                      </em>
                    )}
                    {(count > 0 || (isNew && !news.isFirst)) &&
                      (gone?.text ?? text) !== "" &&
                      " · "}
                    {gone?.text ?? (text || "\u00a0")}
                  </small>
                </span>
              </button>
            </div>
          );
        })}
      </div>
      {children}
    </div>
  );
});

export const tabId = (channelId: string) => `mh-tab-${channelId}`;
