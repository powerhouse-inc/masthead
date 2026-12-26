/** What stands in the way, beside the thing it is about. */
import type { Problem } from "../../../../lib/compose.js";
import { spotOf, type Spot } from "./advice.js";

export function Problems({
  found,
  spot,
  id,
}: {
  found: readonly Problem[];
  spot: Spot;
  id?: string;
}) {
  const here = found.filter((one) => spotOf(one) === spot);
  if (here.length === 0) return null;
  return (
    <ul id={id} className="grid max-w-[68ch] gap-1.5 text-mh-sm wrap-anywhere">
      {here.map(({ level, message }) => (
        <li
          key={message}
          className={
            level === "stop"
              ? "font-semibold text-mh-red"
              : "border-l-2 border-mh-pencil-line pl-2.5 text-mh-ink-soft"
          }
        >
          {message}
        </li>
      ))}
    </ul>
  );
}
