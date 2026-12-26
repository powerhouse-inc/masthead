/** A small sign for each channel. Drawn for Masthead, not the platforms' logos. */
import type { ReactNode } from "react";
import { Drawing } from "./icons.js";

const Dot = ({ x, y, r = 1.6 }: { x: number; y: number; r?: number }) => (
  <circle cx={x} cy={y} r={r} fill="currentColor" stroke="none" />
);

const MEDIUM = (
  <Drawing>
    <circle cx="12" cy="12" r="7.5" />
    <path d="M12 4.5a7.5 7.5 0 0 1 0 15z" fill="currentColor" stroke="none" />
  </Drawing>
);

/** By module. */
const MARKS: Partial<Record<string, ReactNode>> = {
  blog: <Drawing d="M5 6.5h14M5 12h14M5 17.5h8" />,
  substack: (
    <Drawing d="M12 4.5l7 3.6-7 3.6-7-3.6zM5 12l7 3.6 7-3.6M5 16l7 3.6 7-3.6" />
  ),
  wordpress: <Drawing d="M4 7l4 10 4-9 4 9 4-10" />,
  ghost: (
    <Drawing d="M6 19.5V11a6 6 0 0 1 12 0v8.5l-3-2-3 2-3-2z">
      <Dot x={10} y={11} r={1.2} />
      <Dot x={14} y={11} r={1.2} />
    </Drawing>
  ),
  medium: MEDIUM,
  "medium-import": MEDIUM,
  dev: <Drawing d="M9 7l-5 5 5 5M15 7l5 5-5 5" />,
  hashnode: <Drawing d="M9.5 5l-2 14M16.5 5l-2 14M5 9.5h14.5M4.5 14.5H19" />,
  x: <Drawing d="M6.5 5c5.5 4 5.5 10 0 14M17.5 5c-5.5 4-5.5 10 0 14" />,
  linkedin: (
    <Drawing d="M9.8 12h4.4">
      <circle cx="6.5" cy="12" r="3" />
      <circle cx="17.5" cy="12" r="3" />
    </Drawing>
  ),
  bluesky: (
    <Drawing d="M4 17h16M7 17a5 5 0 0 1 10 0M12 6v2M5.5 9.5l1.3 1.3M18.5 9.5l-1.3 1.3" />
  ),
  mastodon: <Drawing d="M6 5c-.5 9 5 14.5 13 14-5-3-7-7.5-7-14z" />,
  threads: <Drawing d="M7 5c11 0 11 6 5 7s-6 7 5 7" />,
  instagram: (
    <Drawing d="M6.5 15l4-4 7 6">
      <rect x="6.5" y="4.5" width="11" height="15" rx="1" />
      <Dot x={14} y={8.5} r={1.3} />
    </Drawing>
  ),
  facebook: <Drawing d="M7 20V4.5h11L15 8.5l3 4H7" />,
  mailchimp: (
    <Drawing d="M4.5 8l7.5 5.5L19.5 8">
      <rect x="4" y="6" width="16" height="12" rx="1" />
    </Drawing>
  ),
  buttondown: (
    <Drawing>
      <circle cx="12" cy="12" r="7.5" />
      <Dot x={9.7} y={9.7} r={1.2} />
      <Dot x={14.3} y={9.7} r={1.2} />
      <Dot x={9.7} y={14.3} r={1.2} />
      <Dot x={14.3} y={14.3} r={1.2} />
    </Drawing>
  ),
  telegram: (
    <Drawing d="M4.5 9h7M12.5 15h7">
      <Dot x={17} y={9} />
      <Dot x={7} y={15} />
    </Drawing>
  ),
  discord: (
    <Drawing d="M5.5 13v-1.5a6.5 6.5 0 0 1 13 0V13">
      <rect x="4" y="13" width="4" height="6" rx="1" />
      <rect x="16" y="13" width="4" height="6" rx="1" />
    </Drawing>
  ),
  slack: <Drawing d="M5 5v14M19 5v14M5 7.5c3 11 11 11 14 0" />,
  webhook: (
    <Drawing d="M14 8v6a4.5 4.5 0 1 1-9 0v-1.5l2.5 2">
      <circle cx="14" cy="5.5" r="2.3" />
    </Drawing>
  ),
};

export interface ChannelMarkProps {
  /** The channel's module. One without a drawing gets its first letter. */
  moduleId: string;
  /** Read out and shown on hover. Leave it out where the name is beside it. */
  name?: string;
  /** `on`: live, or approved. `trouble`: needs a person. */
  state?: "off" | "on" | "trouble";
  size?: "s" | "m" | "l";
}

export function ChannelMark({
  moduleId,
  name,
  state = "off",
  size = "m",
}: ChannelMarkProps) {
  return (
    <span
      className="mh-mark"
      data-size={size}
      data-state={state}
      title={name}
      role={name === undefined ? undefined : "img"}
      aria-label={name}
      aria-hidden={name === undefined}
    >
      {MARKS[moduleId] ?? (
        <b className="text-mh-xs leading-none font-semibold uppercase">
          {(name ?? moduleId).slice(0, 1)}
        </b>
      )}
    </span>
  );
}
