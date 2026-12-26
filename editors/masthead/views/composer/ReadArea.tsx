/** A part of the page that a reviewer is led to, and what is gone from it. */
import { createContext, useContext, type ReactNode } from "react";
import type { NewPart } from "../../lib/what-is-new.js";
import { goneName } from "./on-screen.js";
import type { Reading } from "./use-reading.js";

/** For the parts of the page, so that not each of them has to hand it on. */
export const ReadingContext = createContext<Reading | null>(null);

/**
 * The frame that `on-screen.ts` finds by its name. "Read …" puts the keyboard
 * here, and Enter leads on from here.
 */
export function ReadArea({
  name,
  label,
  channelId,
  field,
  part,
  className = "",
  children,
}: {
  name: string;
  /** What it is, for those who can't see it. */
  label: string;
  channelId?: string | null;
  field?: string | null;
  /** The key of what no tab shows. */
  part?: string;
  className?: string;
  children: ReactNode;
}) {
  const reading = useContext(ReadingContext);
  return (
    <div
      className={className}
      data-read={name}
      data-channel={channelId ?? undefined}
      data-field={field ?? undefined}
      data-part={part}
      role="group"
      aria-label={label}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key !== "Enter" || event.target !== event.currentTarget) {
          return;
        }
        event.preventDefault();
        reading?.goOn();
      }}
    >
      {children}
    </div>
  );
}

/**
 * The approved words that are gone, in full, below the text that they stood in.
 * A mark in the text says where. Only for a reviewer, who says yes to that, too:
 * whoever writes knows what they take out.
 */
export function TakenOut({ of: isAbout }: { of: (part: NewPart) => boolean }) {
  const reading = useContext(ReadingContext);
  if (!reading?.isReviewer) return null;
  const parts = reading.news.parts.filter(
    (part) => isAbout(part) && part.gone.length > 0,
  );
  return parts.map((part) => (
    <div
      key={part.key}
      className="mt-3 border-l-4 border-mh-red pl-3 text-mh-sm wrap-anywhere"
    >
      <h3 className="font-semibold">Taken out since it was approved</h3>
      <ul className="mt-1 grid gap-1">
        {part.gone.map((words, run) => (
          // The same words can go twice.
          <li key={run} className="whitespace-pre-line">
            <del className="mh-gone" data-gone={goneName(part, run)}>
              {words}
            </del>
          </li>
        ))}
      </ul>
    </div>
  ));
}
