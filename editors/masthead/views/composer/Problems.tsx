/** What stands in the way, beside the thing it is about. */
import type { Problem } from "../../../../lib/compose.js";
import { grouped, spotOf, type Spot } from "./advice.js";
import { goalAt, type Goal } from "./goal.js";

const lookOf = ({ level }: Problem) =>
  level === "stop"
    ? "font-semibold text-mh-red"
    : "border-l-2 border-mh-pencil-line pl-2.5 text-mh-ink-soft";

export function Problems({
  found,
  spot,
  id,
}: {
  found: readonly Problem[];
  spot: Spot;
  id?: string;
}) {
  // Several places can have the same against it.
  const here = grouped(found.filter((one) => spotOf(one) === spot));
  if (here.length === 0) return null;
  return (
    <ul id={id} className="grid max-w-[68ch] gap-1.5 text-mh-sm wrap-anywhere">
      {here.map((problem) => (
        <li key={problem.message} className={lookOf(problem)}>
          {problem.message}
        </li>
      ))}
    </ul>
  );
}

const FIELDS = { summary: "summary", tags: "tags" } as const;

/** On the tab of a place: what it has against a field that isn’t on this tab. */
export function ProblemsElsewhere({
  found,
  onGo,
}: {
  /** Of this place. */
  found: readonly Problem[];
  onGo: (goal: Goal) => void;
}) {
  const here = grouped(found.filter((one) => spotOf(one) in FIELDS));
  if (here.length === 0) return null;
  return (
    <ul className="grid max-w-[68ch] gap-1.5 text-mh-sm wrap-anywhere">
      {here.map((problem) => {
        const spot = spotOf(problem) as keyof typeof FIELDS;
        return (
          <li key={problem.message} className={lookOf(problem)}>
            {problem.message}{" "}
            <button
              type="button"
              className="mh-link text-mh-ink"
              onClick={() => onGo(goalAt(null, spot))}
            >
              Go to the {FIELDS[spot]}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
