/** Below a text: how long it is, what the colors mean, and whose is new. */
import { useRoom } from "../../lib/use-newsroom.js";
import { capital } from "../../lib/time.js";
import { useHost } from "../../shell/host.js";
import { lengthSays } from "./Places.js";
import type { Length } from "./limits.js";

export function Counter({ length }: { length: Length | undefined }) {
  if (!length) return null;
  const { count, max, unit } = length;
  const isOver = max !== null && count > max;
  return (
    <>
      <b
        className={`font-semibold tabular-nums ${isOver ? "text-mh-red" : ""}`}
      >
        {lengthSays(length)}
        {max !== null && unit === "characters" && " characters"}
      </b>
      {max !== null && (
        <span className="mh-length" data-over={isOver || undefined}>
          <i style={{ width: `${Math.min(100, (count / max) * 100)}%` }} />
        </span>
      )}
    </>
  );
}

/** What blue and black say, as far as both are there. */
export function InkKey({
  hasNew,
  hasApproved,
}: {
  hasNew: boolean;
  hasApproved: boolean;
}) {
  const { isDark } = useHost();
  return (
    <span className="flex flex-wrap gap-x-4 text-mh-xs text-mh-ink-soft">
      {hasNew && (
        <span>
          <b className="font-semibold text-mh-pencil">Blue</b> is not approved
          yet
        </span>
      )}
      {hasApproved && (
        <span>
          <b className="font-semibold text-mh-ink">
            {isDark ? "White" : "Black"}
          </b>{" "}
          is approved
        </span>
      )}
    </span>
  );
}

/** Whose the new words are, where several have written. A press shows them. */
export function Writers({
  writers,
  whose,
  onShow,
}: {
  writers: readonly [person: string, words: number][];
  whose: string | null;
  onShow: (person: string | null) => void;
}) {
  const room = useRoom();
  const others = writers.filter(([id]) => id !== room.me.id);
  // One's own words need no name, and one other's are named in the review.
  if (writers.length < 2 && others.length === 0) return null;
  return (
    <span className="flex flex-wrap items-center gap-1.5 text-mh-xs">
      <span className="text-mh-ink-soft">New words:</span>
      {writers.map(([id, words]) => (
        <button
          key={id}
          type="button"
          className="mh-who"
          aria-pressed={whose === id}
          onClick={() => onShow(whose === id ? null : id)}
        >
          {capital(room.shortName(id))} {words}
        </button>
      ))}
      {others.length > 0 && writers.length > 1 && (
        <span className="text-mh-ink-soft">Dotted isn’t yours.</span>
      )}
    </span>
  );
}
