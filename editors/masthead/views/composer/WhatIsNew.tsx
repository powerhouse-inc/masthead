/** All that an approval would add, place by place, each a press away. */
import { useMemo } from "react";
import type { PostDoc } from "../../lib/newsroom.js";
import { capital, joined } from "../../lib/time.js";
import { useRoom } from "../../lib/use-newsroom.js";
import {
  partName,
  partNews,
  readSays,
  type NewPart,
} from "../../lib/what-is-new.js";
import { ChannelMark, Icon, IconButton, MediaView } from "../../ui/index.js";
import { linesOf, marksOf } from "./marks.js";
import { useIsRead, type Reading } from "./use-reading.js";

/** The words that were taken out, as far as there is room for them. */
const MOST = 90;
const RUNS = 3;
const shortened = (words: string) =>
  words.length > MOST ? `${words.slice(0, MOST).trimEnd()}…` : words;

export function WhatIsNew({
  reading,
  post,
}: {
  reading: Reading;
  /** As it is on the screen. */
  post: PostDoc;
}) {
  const { news, stops, step } = reading;
  const { isFirst, parts, gone, onlySpace } = news;
  if (parts.length === 0 && gone.length === 0 && !onlySpace) return null;
  return (
    <div>
      <div className="flex min-h-9 items-center justify-between gap-2">
        <h2 className="font-semibold">
          {isFirst ? "All of it is new" : "What is new"}
        </h2>
        {stops.length > 1 && <Stepper step={step} />}
      </div>
      {onlySpace && (
        <p className="mt-1 text-mh-sm text-mh-ink-soft">
          Only the space between words has changed.
        </p>
      )}
      <ul className="mh-news-list">
        {parts.map((part) => (
          <Row key={part.key} part={part} reading={reading} post={post} />
        ))}
      </ul>
      {gone.length > 0 && (
        <p className="mt-2 border-l-4 border-mh-red pl-3 text-mh-sm wrap-anywhere">
          {capital(joined(gone))} {gone.length > 1 ? "were" : "was"} taken out.
        </p>
      )}
    </div>
  );
}

export const Stepper = ({ step }: Pick<Reading, "step">) => (
  <span className="-mr-2 flex flex-none">
    <IconButton
      icon="left"
      label="New words before these"
      onClick={() => step(-1)}
    />
    <IconButton icon="right" label="Next new words" onClick={() => step(1)} />
  </span>
);

function Row({
  part,
  reading,
  post,
}: {
  part: NewPart;
  reading: Reading;
  post: PostDoc;
}) {
  const room = useRoom();
  const isRead = useIsRead(part, reading);
  const { key, channelId, isHidden, gone } = part;
  const file = isHidden
    ? post.state.media.find(({ id }) => key === `file:${id}`)
    : undefined;
  const content = (
    <>
      <span className="grid w-6 flex-none place-items-center">
        {channelId !== null && (
          <ChannelMark
            moduleId={room.channel(channelId)?.moduleId ?? "gone"}
            size="s"
          />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <b className="font-semibold text-mh-pencil">
          {capital(partName(part))}
        </b>{" "}
        <span className="text-mh-ink-soft">{partNews(part)}</span>
      </span>
      {isRead && (
        <span className="mh-read">
          <Icon name="check" />
          <span className="sr-only">You have read it</span>
        </span>
      )}
    </>
  );
  return (
    <li>
      {isHidden ? (
        <div className="mh-news-row">{content}</div>
      ) : (
        <button
          type="button"
          className="mh-news-row"
          title={readSays(part)}
          onClick={() => reading.go(part)}
        >
          {content}
        </button>
      )}
      {isHidden && (
        <div
          data-read="hidden"
          data-part={key}
          className="mt-1 ml-10 max-h-80 overflow-y-auto"
        >
          {file && <MediaView media={file} />}
          <Lines part={part} />
        </div>
      )}
      {!isHidden && gone.length > 0 && (
        <p className="ml-10 pr-2 pb-1 wrap-anywhere text-mh-ink-soft">
          Taken out:{" "}
          {gone.slice(0, RUNS).map((words, index) => (
            // The same words can go twice.
            <span key={index}>
              {index > 0 && ", "}
              <del className="mh-gone" title={words}>
                {shortened(words)}
              </del>
            </span>
          ))}
          {gone.length > RUNS && ` and ${gone.length - RUNS} more`}
        </p>
      )}
    </li>
  );
}

/** A text that no tab shows, line by line as a field shows it. */
function Lines({ part: { text, approved } }: { part: NewPart }) {
  const lines = useMemo(() => {
    const none = { isMarked: true, authors: [], over: null, hasLink: false };
    return linesOf(marksOf(text, { ...none, approved }));
  }, [text, approved]);
  return (
    <div className="mh-mirror wrap-anywhere whitespace-pre-wrap">
      {lines.map((line, index) => (
        <div key={index}>
          {line.map((mark, at) => (
            <span
              key={at}
              className={`${mark.fresh ? "mh-new" : ""} ${mark.cut ? "mh-cut" : ""}`}
            >
              {mark.text}
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}
