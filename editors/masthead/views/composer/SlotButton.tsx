/** Beside the status: when it goes out. */
import { can } from "../../../../lib/roles.js";
import type { PostDoc } from "../../lib/newsroom.js";
import { missedSlotOf, slotOf } from "../../lib/standing.js";
import { capital } from "../../lib/time.js";
import { useMinute, useRoom } from "../../lib/use-newsroom.js";

/** The button beside the status, or the time alone for those who may not plan. */
export function SlotButton({
  post,
  onOpen,
}: {
  post: PostDoc;
  onOpen: () => void;
}) {
  const room = useRoom();
  const now = useMinute();
  const { state } = post;
  const { status, publishedAt, publishingStartedAt } = state;
  const { times, publication } = room;
  if (status === "ARCHIVED") return null;
  const started = publishedAt ?? publishingStartedAt;
  if (status === "PUBLISHED" || status === "PUBLISHING") {
    return (
      started && (
        <span className="text-mh-sm text-mh-ink-soft">
          {status === "PUBLISHED" ? "Went out" : "Started"}{" "}
          {times.whenAt(Date.parse(started), now)}
        </span>
      )
    );
  }
  const at = slotOf(state);
  const isMissed = missedSlotOf(state, room.rules) !== null;
  const slot = publication.slots.find(
    ({ id }) => id === state.schedule?.slotId,
  );
  const says =
    at === null || isMissed ? "No slot yet" : capital(times.when(at, now));
  const label = at === null || isMissed ? null : slot?.label;
  if (!can(room.me.role, "schedule", false)) {
    return (
      <span className="text-mh-sm">
        <span className="text-mh-ink-soft">{at !== null && "Slot "}</span>
        {says}
      </span>
    );
  }
  return (
    <button type="button" className="mh-pick mh-when" onClick={onOpen}>
      <span className="font-normal text-mh-ink-soft mh-phone:sr-only!">
        {at === null || isMissed ? "Slot" : "Goes out"}{" "}
      </span>
      {says}
      {label && <span className="mh-phone:hidden!"> ({label})</span>}
    </button>
  );
}
