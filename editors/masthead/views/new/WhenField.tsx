/** The slot: the next free one that suits the post, another one, or none yet. */
import { memo } from "react";
import { can } from "../../../../lib/roles.js";
import type { NewDraft } from "../../lib/new-draft.js";
import {
  nextSlotFor,
  slotFor,
  slotTrouble,
  soonerSlot,
  type FreeSlot,
  type When,
} from "../../lib/new-slot.js";
import type { PostDoc } from "../../lib/newsroom.js";
import { goesTo } from "../../lib/picking-words.js";
import { hrefOf } from "../../lib/place.js";
import { adminsOf } from "../../lib/room.js";
import { capital } from "../../lib/time.js";
import { useMinute, useRoom } from "../../lib/use-newsroom.js";

/** So many are listed. The calendar has the rest. */
const LISTED = 12;
const valueOf = (at: number, slotId: string | null) => `${at} ${slotId ?? ""}`;

export const WhenField = memo(function WhenField({
  when,
  places,
  posts,
  free,
  onChange,
}: {
  when: When;
  places: NewDraft["places"];
  posts: readonly PostDoc[];
  free: readonly FreeSlot[];
  onChange: (when: When) => void;
}) {
  const room = useRoom();
  const now = useMinute();
  const { times } = room;
  if (!can(room.me.role, "schedule", false)) {
    return (
      <div>
        <h2 className="mh-label">When does it go out?</h2>
        <p className="text-mh-ink-soft">
          {when.kind === "at" && when.at > now
            ? `You come from the slot ${times.whenAt(when.at, now)}. Only an editor can give it to the post, so tell one.`
            : "An editor chooses the slot. You don’t have to do anything."}
        </p>
      </div>
    );
  }

  const mayAdd = can(room.me.role, "manageSlots", false);
  const next = nextSlotFor(places, free, room, now);
  const slot = slotFor({ when, places }, free, room, now);
  const sooner =
    when.kind === "next" ? soonerSlot(places, free, room, now) : null;
  const trouble = slotTrouble(when, posts, room, now);
  const listed = free.slice(0, LISTED);
  const nameOf = (at: number, label?: string | null) =>
    `${capital(times.when(at, now))}${label ? ` (${label})` : ""}`;
  const labelOf = (slotId: string | null) =>
    room.publication.slots.find(({ id }) => id === slotId)?.label;
  const isListed = (at: number) => listed.some((one) => one.at === at);
  // What was chosen stays in the list, also if it isn't free any more.
  const chosen = when.kind === "at" && !isListed(when.at) ? when : null;
  const value =
    when.kind === "at"
      ? valueOf(when.at, when.slotId)
      : when.kind === "next" && next
        ? "next"
        : "later";

  const about =
    places.length === 0
      ? ""
      : slot
        ? goesTo(places, slot.at, room)
        : free.length === 0
          ? `There is no free slot. It waits until somebody gives it one.${mayAdd ? "" : ` ${capital(adminsOf(room))} can add slots.`}`
          : "It waits until somebody gives it a slot.";

  function choose(picked: string) {
    if (picked === "next" || picked === "later") {
      return onChange({ kind: picked });
    }
    const [at, ...slotId] = picked.split(" ");
    onChange({ kind: "at", at: Number(at), slotId: slotId.join(" ") || null });
  }
  return (
    <div>
      <label className="mh-label" htmlFor="mh-when">
        When does it go out?
      </label>
      <select
        id="mh-when"
        className="mh-pick w-full"
        value={value}
        aria-invalid={trouble !== null || undefined}
        aria-describedby="mh-when-about"
        onChange={(event) => choose(event.target.value)}
      >
        {next && (
          <option value="next">
            {next.at === free[0].at ? "Next free" : "Next that suits it"}:{" "}
            {nameOf(next.at, next.slot.label)}
          </option>
        )}
        <option value="later">Later, no slot yet</option>
        {chosen && (
          <option value={valueOf(chosen.at, chosen.slotId)}>
            {nameOf(chosen.at, labelOf(chosen.slotId))}
          </option>
        )}
        {listed.map(({ at, slot: { id, label } }) => (
          <option key={at} value={valueOf(at, id)}>
            {nameOf(at, label)}
          </option>
        ))}
      </select>
      <div id="mh-when-about" className="mt-2.5 grid gap-1.5" role="status">
        {trouble ? (
          <p className="font-semibold text-mh-red">{trouble.text}</p>
        ) : (
          <p className="text-pretty text-mh-ink-soft">
            {about}{" "}
            {mayAdd && free.length === 0 && (
              <a className="mh-link" href={hrefOf("settings", "slots")}>
                Add a slot
              </a>
            )}
          </p>
        )}
      </div>
      {sooner && (
        <button
          type="button"
          className="mh-sooner"
          onClick={() =>
            onChange({ kind: "at", at: sooner.at, slotId: sooner.slot.id })
          }
        >
          <b>Sooner: {capital(times.when(sooner.at, now))}</b>
          {sooner.isFor !== null && `, meant for “${sooner.isFor}”`}
        </button>
      )}
    </div>
  );
});
