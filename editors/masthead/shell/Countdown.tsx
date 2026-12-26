import { countdown, HOUR } from "../lib/time.js";

/** Two digits before the minutes, or two and two around the days. */
const WIDE = /^\d\d(:\d\d:|d \d\d)/;

/**
 * The time that is left, as digits. On the Desk it has the same room whatever
 * it says, enough for the widest digits, so what stands beside it never moves:
 * not with a digit, and not when the hours are over. The gap is wider at times
 * for that. See `--room` in `run.css`.
 *
 * The digits themselves can't be of one width: the typeface's 1 is half as wide
 * as its 0, and in equal places they either collide or fall apart.
 */
export function Countdown({ left }: { left: number }) {
  const text = countdown(left);
  const size = left < HOUR ? undefined : WIDE.test(text) ? "wide" : "long";
  return (
    <span className="mh-clock" role="timer" data-size={size}>
      {text}
    </span>
  );
}
