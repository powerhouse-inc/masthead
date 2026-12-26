/**
 * Pieces that several previews are put together from. `data-sent` names what the
 * place gets, and `as-sent.test.tsx` compares it with what the piece sends.
 */
import { useState, type ReactNode } from "react";
import { marksIn } from "../../../../../lib/sent/marks.js";
import { MediaView } from "../../../ui/index.js";
import { initialsOf } from "../../../ui/Avatar.js";
import { asRead, type MainLink } from "../link.js";
import type { Media } from "./types.js";

/** Whose account it is, as a picture that nobody has uploaded. */
export const Face = ({
  name,
  isSquare = false,
}: {
  name: string;
  isSquare?: boolean;
}) => (
  <span className="mh-pv-face" data-square={isSquare || undefined} aria-hidden>
    {initialsOf(name)}
  </span>
);

export const Nothing = ({ children }: { children?: ReactNode }) => (
  <span className="mh-pv-soft" data-aside>
    {children ?? "Nothing written yet"}
  </span>
);

/** A plain text with its links, hashtags and names, as the platform shows it. */
export function Plain({
  text,
  link,
  moduleId,
}: {
  text: string;
  link: MainLink | null;
  moduleId: string;
}) {
  if (text.trim() === "") return <Nothing />;
  const parts: ReactNode[] = [];
  let at = 0;
  for (const { from, to, is } of marksIn(moduleId, text)) {
    parts.push(asRead(text.slice(at, from), link));
    parts.push(
      <span key={from} className="mh-pv-link" data-is={is}>
        {asRead(text.slice(from, to), link)}
      </span>,
    );
    at = to;
  }
  return (
    <span data-sent="text">
      {parts}
      {asRead(text.slice(at), link)}
    </span>
  );
}

/** The start of a long text, as some places show it, with the rest a press away. */
export function Fold({
  text,
  most,
  more,
  children,
}: {
  text: string;
  most: number;
  /** What the place calls the way to the rest. */
  more: string;
  children: (text: string) => ReactNode;
}) {
  const [isOpen, setOpen] = useState(false);
  if (isOpen || text.length <= most) return children(text);
  const end = text.lastIndexOf(" ", most);
  return (
    <>
      {children(text.slice(0, end > 0 ? end : most))}
      <span data-aside>
        …{" "}
        <button
          type="button"
          className="mh-pv-more"
          onClick={() => setOpen(true)}
        >
          {more}
        </button>
      </span>
    </>
  );
}

export const Attached = ({
  media,
  hasAiMark = false,
}: {
  media: Media | null;
  /** The place says that it was made with AI. */
  hasAiMark?: boolean;
}) =>
  media && (
    <div className="mh-pv-media">
      <MediaView media={media} />
      {hasAiMark && media.aiGenerated && (
        <small data-sent="ai">Made with AI</small>
      )}
    </div>
  );

/** What a link shows below a post. */
export function Card({
  title,
  description,
  site,
  media,
  isSent = false,
}: {
  title: string;
  description?: string;
  site: string;
  media?: Media | null;
  /** The piece makes it. Otherwise the platform does, from the page. */
  isSent?: boolean;
}) {
  return (
    <div className="mh-pv-card" data-aside={!isSent || undefined}>
      {media && <MediaView media={media} />}
      <div>
        <small data-aside>{site}</small>
        <b data-sent="card-title">{title.trim() || "Untitled"}</b>
        {description?.trim() && <p data-sent="card-text">{description}</p>}
      </div>
    </div>
  );
}

export const Note = ({ children }: { children: ReactNode }) => (
  <p className="mh-pv-soft mt-2 text-mh-xs" data-aside>
    {children}
  </p>
);
