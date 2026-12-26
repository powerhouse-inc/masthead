/** What stands in the way, beside the thing it is about. */
import type { Problem } from "../../../../lib/compose.js";
import { can } from "../../../../lib/roles.js";
import { toConnect } from "../../lib/after-refusal.js";
import { hrefOf } from "../../lib/place.js";
import { useRoom } from "../../lib/use-newsroom.js";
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
          {problem.message} {spot === "place" && <ToChannel of={problem} />}
        </li>
      ))}
    </ul>
  );
}

/** The way to the channel, for whoever may put it right. */
function ToChannel({ of: { channelId, code } }: { of: Problem }) {
  const room = useRoom();
  const isItsOwn = code === "channel-off" || code === "channel-disconnected";
  const mayFix = can(room.me.role, "manageChannels", false);
  if (channelId === null || !isItsOwn || !mayFix) return null;
  return (
    <a className="mh-link" href={hrefOf("integrations", channelId)}>
      {toConnect(channelId, room)}
    </a>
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
