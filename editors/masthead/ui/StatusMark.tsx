import type { ReactNode } from "react";
import type { PostState } from "../lib/newsroom.js";
import { STATUS_NAMES } from "../lib/standing.js";

export type StatusName = PostState["status"] | "MISSED";

const Ring = ({ dashed }: { dashed?: boolean }) => (
  <circle
    cx="8"
    cy="8"
    r="6.4"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeDasharray={dashed ? "2.5 2.5" : undefined}
  />
);

/** A circle that fills the closer a post is to going out. */
const GLYPHS: Record<StatusName, [tone: string, drawing: ReactNode]> = {
  IDEA: ["pencil", <Ring key="ring" dashed />],
  DRAFT: ["pencil", <Ring key="ring" />],
  IN_REVIEW: [
    "pencil",
    <>
      <Ring />
      <path d="M8 1.6a6.4 6.4 0 0 1 0 12.8z" fill="currentColor" />
    </>,
  ],
  CHANGES_REQUESTED: [
    "red",
    <>
      <Ring />
      <path d="M5 8h6" stroke="currentColor" strokeWidth="2" />
    </>,
  ],
  APPROVED: [
    "ink",
    <circle key="disc" cx="8" cy="8" r="7.4" fill="currentColor" />,
  ],
  PUBLISHING: [
    "ink",
    <>
      <Ring />
      <circle cx="8" cy="8" r="3" fill="currentColor" />
    </>,
  ],
  PUBLISHED: [
    "ink",
    <path
      key="check"
      d="M2.5 8.5l3.5 3.5 7.5-8"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    />,
  ],
  ARCHIVED: [
    "pencil",
    <path key="dash" d="M3 8h10" stroke="currentColor" strokeWidth="2.5" />,
  ],
  MISSED: [
    "red",
    <>
      <Ring />
      <path
        d="M8 4.5V8l2.5 1.5"
        stroke="currentColor"
        strokeWidth="1.8"
        fill="none"
      />
    </>,
  ],
};

const nameOf = (status: StatusName) =>
  status === "MISSED" ? "Missed its slot" : STATUS_NAMES[status];

export interface StatusMarkProps {
  status: StatusName;
  /** Without its word, only where that stands beside it anyway. */
  bare?: boolean;
}

export function StatusMark({ status, bare }: StatusMarkProps) {
  const [tone, drawing] = GLYPHS[status];
  const glyph = (
    <svg
      className="mh-glyph"
      data-tone={tone}
      viewBox="0 0 16 16"
      role={bare ? "img" : undefined}
      aria-label={bare ? nameOf(status) : undefined}
      aria-hidden={bare ? undefined : true}
    >
      {drawing}
    </svg>
  );
  if (bare) return glyph;
  return (
    <span className="mh-status">
      {glyph}
      {nameOf(status)}
    </span>
  );
}
