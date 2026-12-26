/** Pieces that several previews are put together from. */
import { useState, type MouseEvent, type ReactNode } from "react";
import type { Composed } from "../../../../../lib/compose.js";
import { MediaView } from "../../../ui/index.js";
import { initialsOf } from "../../../ui/Avatar.js";
import type { MainLink } from "../link.js";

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
  <span className="mh-pv-soft">{children ?? "Nothing written yet"}</span>
);

const SPECIAL =
  /(\{link\}|https?:\/\/[^\s<>]+|(?<![\p{L}\p{N}_&/])#[\p{L}\p{N}_]*\p{L}[\p{L}\p{N}_]*)/gu;

/** A plain text with its links, as a platform shows it. */
export function Plain({
  text,
  link,
  hasTags = false,
}: {
  text: string;
  link: MainLink | null;
  /** Whether the place makes links of hashtags. */
  hasTags?: boolean;
}) {
  if (text.trim() === "") return <Nothing />;
  return text.split(SPECIAL).map((part, index) => {
    if (index % 2 === 0) return part;
    if (part.startsWith("#") && !hasTags) return part;
    // The parts of a text have no names of their own.
    return (
      <span key={index} className="mh-pv-link">
        {part === "{link}" ? (link?.text ?? part) : part}
      </span>
    );
  });
}

/** The start of a long text, as some places show it, with the rest a press away. */
export function Fold({
  text,
  most,
  children,
}: {
  text: string;
  most: number;
  children: (text: string) => ReactNode;
}) {
  const [isOpen, setOpen] = useState(false);
  if (isOpen || text.length <= most) return children(text);
  const end = text.lastIndexOf(" ", most);
  return (
    <>
      {children(text.slice(0, end > 0 ? end : most))}…{" "}
      <button
        type="button"
        className="mh-pv-soft font-semibold"
        onClick={() => setOpen(true)}
      >
        more
      </button>
    </>
  );
}

export const Attached = ({ media }: { media: Composed["media"] }) =>
  media && (
    <div className="mh-pv-media">
      <MediaView media={media} />
      {media.aiGenerated && <small>Made with AI</small>}
    </div>
  );

/** What a link shows below a post. */
export function Card({
  title,
  description,
  site,
  media,
}: {
  title: string;
  description?: string;
  site: string;
  media?: Composed["media"];
}) {
  return (
    <div className="mh-pv-card">
      {media && <MediaView media={media} />}
      <div>
        <small>{site}</small>
        <b>{title.trim() || "Untitled"}</b>
        {description?.trim() && <p>{description}</p>}
      </div>
    </div>
  );
}

/** HTML from `renderMarkdown`, which escapes all that somebody typed. */
export function Html({ html, className }: { html: string; className: string }) {
  function onClick(event: MouseEvent) {
    const link = (event.target as Element).closest("a");
    if (!link) return;
    // The writer's own tab stays with the text.
    event.preventDefault();
    window.open(link.href, "_blank", "noopener,noreferrer");
  }
  return (
    <div
      className={className}
      onClick={onClick}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
