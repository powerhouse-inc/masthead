import { freeSlots } from "../../lib/gaps.js";
import type { PostDoc } from "../../lib/newsroom.js";
import { capital } from "../../lib/time.js";
import { useMinute, useReady, useRoom } from "../../lib/use-newsroom.js";
import { usePlan } from "../../lib/use-plan.js";
import { can } from "../../../../lib/roles.js";
import { Button, Menu, useWaits, type MenuItem } from "../../ui/index.js";

const OFFERED = 7;

/** The next free slots, for a post that has one or needs one. */
export function MoveMenu({
  post,
  label = "Move to another slot",
}: {
  post: PostDoc;
  label?: string;
}) {
  const { posts } = useReady();
  const room = useRoom();
  const now = useMinute();
  const { moveTo, takeOff, isBusy } = usePlan();
  const waits = useWaits();
  if (!can(room.me.role, "schedule", false)) return null;

  const slots = freeSlots(posts, room, now, OFFERED);
  const items: MenuItem[] = slots.map(({ at, slot }) => ({
    key: String(at),
    label: capital(room.times.when(at, now)),
    hint: slot.label ?? undefined,
    isOff: waits !== null,
    onSelect: () => void moveTo(post, { at: new Date(at), slotId: slot.id }),
  }));
  if (post.state.schedule) {
    items.push({
      key: "none",
      label: "No slot",
      hint: "It stays here until it gets one.",
      isOff: waits !== null,
      onSelect: () => void takeOff(post),
    });
  }
  const note =
    waits ??
    (slots.length > 0
      ? "Free slots, the next one first"
      : "There is no free slot. An admin can add slots in the settings.");
  return (
    <Menu label={label} items={items} note={note}>
      {(trigger) => (
        <Button {...trigger} busy={isBusy}>
          {label}
        </Button>
      )}
    </Menu>
  );
}
