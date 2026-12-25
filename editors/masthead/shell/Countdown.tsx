import { useMemo } from "react";
import { countdown, HOUR } from "../lib/time.js";

/**
 * The time that is left, as digits. In `steady` it takes the room of the widest
 * seconds, so what stands beside it doesn't jump at every tick.
 */
export function Countdown({
  left,
  steady,
}: {
  left: number;
  steady?: boolean;
}) {
  const text = countdown(left);
  const widest = useMemo(() => text.replace(/\d\d$/, "00"), [text]);
  const clock = { role: "timer", "data-long": left >= HOUR || undefined };
  if (!steady) {
    return (
      <span className="mh-clock" {...clock}>
        {text}
      </span>
    );
  }
  return (
    <div className="mh-clock mh-steady" {...clock}>
      <span aria-hidden="true">{widest}</span>
      <span>{text}</span>
    </div>
  );
}
