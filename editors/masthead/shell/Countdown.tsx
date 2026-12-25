import { countdown, HOUR } from "../lib/time.js";

/**
 * The time that is left, as digits. In `steady` it keeps room for the widest
 * last digit, so what stands beside it moves only when another digit changes.
 * The digits themselves can't be of one width: the typeface's 1 is half as wide
 * as its 0, and in equal places they either collide or fall apart.
 */
export function Countdown({
  left,
  steady,
}: {
  left: number;
  steady?: boolean;
}) {
  const text = countdown(left);
  const clock = {
    role: "timer",
    "data-long": left >= HOUR || undefined,
  };
  if (!steady) {
    return (
      <span className="mh-clock" {...clock}>
        {text}
      </span>
    );
  }
  return (
    <div className="mh-clock mh-steady" {...clock}>
      <span aria-hidden="true">{text.replace(/\d$/, "0")}</span>
      <span>{text}</span>
    </div>
  );
}
