/** A small sign for each channel: the platform's logo, or a drawing. */
import type { ReactNode } from "react";
import { Drawing } from "./icons.js";
import { LOGOS } from "./logos.js";

const Dot = ({ x, y, r = 1.6 }: { x: number; y: number; r?: number }) => (
  <circle cx={x} cy={y} r={r} fill="currentColor" stroke="none" />
);

const Logo = ({ of }: { of: keyof typeof LOGOS }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d={LOGOS[of]} />
  </svg>
);

/** By module, for what has no logo here. */
const DRAWN: Partial<Record<string, ReactNode>> = {
  blog: <Drawing d="M5 6.5h14M5 12h14M5 17.5h8" />,
  buttondown: (
    <Drawing>
      <circle cx="12" cy="12" r="7.5" />
      <Dot x={9.7} y={9.7} r={1.2} />
      <Dot x={14.3} y={9.7} r={1.2} />
      <Dot x={9.7} y={14.3} r={1.2} />
      <Dot x={14.3} y={14.3} r={1.2} />
    </Drawing>
  ),
  webhook: (
    <Drawing d="M14 8v6a4.5 4.5 0 1 1-9 0v-1.5l2.5 2">
      <circle cx="14" cy="5.5" r="2.3" />
    </Drawing>
  ),
};

/** The import of Medium's is Medium, too. */
const platformOf = (moduleId: string) => moduleId.replace(/-import$/, "");

function signOf(moduleId: string): ReactNode {
  const platform = platformOf(moduleId);
  return Object.hasOwn(LOGOS, platform) ? (
    <Logo of={platform as keyof typeof LOGOS} />
  ) : (
    DRAWN[moduleId]
  );
}

export interface ChannelMarkProps {
  /** The channel's module. One without a sign gets its first letter. */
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
      {signOf(moduleId) ?? (
        <b className="text-mh-xs leading-none font-semibold uppercase">
          {(name ?? moduleId).slice(0, 1)}
        </b>
      )}
    </span>
  );
}
