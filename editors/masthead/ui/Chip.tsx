import type { ReactNode } from "react";
import { ChannelMark } from "./ChannelMark.js";

export interface ChipProps {
  children: ReactNode;
  /** The module whose sign stands in front. */
  moduleId?: string;
  /** Given, it can be on or off. Left out, it does something once. */
  isOn?: boolean;
  onClick: () => void;
}

/** A small choice among several, such as a channel to add. */
export function Chip({ children, moduleId, isOn, onClick }: ChipProps) {
  return (
    <button
      type="button"
      className={moduleId ? "mh-chip" : "mh-chip mh-chip-plain"}
      aria-pressed={isOn}
      onClick={onClick}
    >
      {moduleId && <ChannelMark moduleId={moduleId} size="s" />}
      {children}
    </button>
  );
}
