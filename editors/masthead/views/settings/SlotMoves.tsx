/**
 * Slots are about to fall at other times. Their posts stay where they are, or
 * come along, and the person decides which before anything is saved.
 */
import { useId, useMemo, type ReactNode } from "react";
import type { After } from "../../lib/after.js";
import { slotChange, type SlotChange } from "../../lib/slot-moves.js";
import { useMinute, useReady, useRoom } from "../../lib/use-newsroom.js";
import { Affected, postCount } from "../Affected.js";

export type Choice = "stay" | "along";

const NOTHING: SlotChange = { stay: [], along: [], canMove: 0, seen: [] };

export function useSlotMoves(end: After | null): SlotChange {
  const { posts } = useReady();
  const room = useRoom();
  const now = useMinute();
  return useMemo(
    () => (end?.ok ? slotChange(posts, room, end.room, now) : NOTHING),
    [end, posts, room, now],
  );
}

/** What to add to a toast once it is done. */
export const movedSays = ({ canMove }: SlotChange, choice: Choice) =>
  choice === "along" && canMove > 0
    ? ` ${postCount(canMove)} moved along.`
    : "";

export function SlotMoves({
  found: { stay, along, canMove },
  choice,
  onChoose,
}: {
  found: SlotChange;
  choice: Choice;
  onChoose?: (choice: Choice) => void;
}) {
  const name = useId();
  if (stay.length === 0) return null;
  const rest = along.length - canMove;
  return (
    <div className="grid gap-3">
      <p className="font-semibold">
        It concerns {postCount(stay.length)} that{" "}
        {stay.length === 1 ? "is" : "are"} planned.
      </p>
      {onChoose && (
        <fieldset className="grid gap-2">
          <legend className="mh-label">What happens to them?</legend>
          <Radio
            name={name}
            isOn={choice === "stay"}
            onChoose={() => onChoose("stay")}
          >
            All stay at the moment for which they are planned
          </Radio>
          <Radio
            name={name}
            isOn={choice === "along"}
            isDisabled={canMove === 0}
            onChoose={() => onChoose("along")}
          >
            {canMove === 0
              ? "None of them can move along with its slot"
              : rest === 0
                ? "All move along with their slots"
                : `${postCount(canMove)} ${canMove === 1 ? "moves" : "move"} along with ${canMove === 1 ? "its slot" : "their slots"}, ${rest} ${rest === 1 ? "stays" : "stay"}`}
          </Radio>
        </fieldset>
      )}
      <Affected
        lines={
          (choice === "along" && canMove > 0) || (onChoose && canMove === 0)
            ? along
            : stay
        }
      />
    </div>
  );
}

function Radio({
  name,
  isOn,
  isDisabled,
  onChoose,
  children,
}: {
  name: string;
  isOn: boolean;
  isDisabled?: boolean;
  onChoose: () => void;
  children: ReactNode;
}) {
  return (
    <label className="grid grid-cols-[20px_minmax(0,1fr)] gap-x-2.5">
      <input
        type="radio"
        className="mh-check"
        name={name}
        checked={isOn}
        disabled={isDisabled}
        onChange={onChoose}
      />
      <span>{children}</span>
    </label>
  );
}
