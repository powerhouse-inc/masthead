/** When the post goes out: a slot, any other time, now, or not at all. */
import { useState } from "react";
import { audienceSays, audiencesOf } from "../../lib/audience.js";
import { freeSlots } from "../../lib/gaps.js";
import type { PostDoc, SlotChoice } from "../../lib/newsroom.js";
import { hrefOf } from "../../lib/place.js";
import { whyNotNow } from "../../lib/now.js";
import { routeOf } from "../../lib/route.js";
import { comingUp, runSheet } from "../../lib/runsheet.js";
import {
  isApproved,
  missedSlotOf,
  slotOf,
  titleOf,
} from "../../lib/standing.js";
import { capital } from "../../lib/time.js";
import { useMinute, useReady, useRoom } from "../../lib/use-newsroom.js";
import { usePlan } from "../../lib/use-plan.js";
import { Button, Dialog } from "../../ui/index.js";
import { PublishingNotes } from "../PublishingNotes.js";
import { Choice, Group } from "./Choice.js";
import type { Draft } from "./draft.js";
import { alsoThen, hasPassed, keyOf, type Option } from "./planning.js";
import { useSteps } from "./use-steps.js";

/** So many free slots at first. */
const OFFERED = 6;

export function Plan({
  draft,
  post,
  onClose,
}: {
  draft: Draft;
  post: PostDoc;
  onClose: () => void;
}) {
  const { posts } = useReady();
  const room = useRoom();
  const now = useMinute();
  const { moveTo, swap, takeOff, isBusy } = usePlan();
  const steps = useSteps(draft);
  const { state } = post;
  const { times } = room;
  const at = missedSlotOf(state, room.rules) === null ? slotOf(state) : null;
  const [count, setCount] = useState(OFFERED);
  const [picked, setChosen] = useState<Option | null>(null);
  // A slot can pass while the list is open. Then nothing is chosen any more.
  const isGone = hasPassed(picked, now);
  const chosen = isGone ? null : picked;
  const [date, setDate] = useState(() => times.date(at ?? now));
  const [time, setTime] = useState(() => (at === null ? "" : times.clock(at)));

  const free = freeSlots(posts, room, now, count + 1);
  const others = comingUp(runSheet(posts, room), now).filter(
    (item) =>
      item.kind === "post" &&
      item.post.id !== post.id &&
      item.post.state.status !== "PUBLISHING",
  );
  const typed = times.moment(date, time);
  /** The moment that is chosen, or null. */
  const target =
    chosen === null || chosen.is === "none"
      ? null
      : chosen.is === "now"
        ? now
        : chosen.is === "time"
          ? typed
          : chosen.at;
  const approved = isApproved(state, room.rules);
  const notNow = whyNotNow(state, room);
  const isPast = chosen?.is === "time" && typed !== null && typed <= now;
  const why =
    chosen === null
      ? null
      : chosen.is === "time" && typed === null
        ? "Enter a date and a time."
        : isPast
          ? "This time has passed. Choose a later one."
          : chosen.is === "now"
            ? notNow
            : null;
  const beside =
    chosen?.is === "time" && typed !== null && why === null
      ? alsoThen(posts, post, typed)
      : null;
  const audiences = audiencesOf(state, room);
  const isSent = audiences.length > 0 && approved && target !== null;

  const swapped = others.find(
    (item) => chosen?.is === "swap" && item.post.id === chosen.otherId,
  );
  /** The other post changes its time, too, and may be an email as well. */
  const otherAudiences =
    swapped && at !== null && isApproved(swapped.post.state, room.rules)
      ? audiencesOf(swapped.post.state, room)
      : [];
  /** Of these, the dialog says whom they reach. */
  const told = [
    ...(isSent ? [post.id] : []),
    ...(swapped && otherAudiences.length > 0 ? [swapped.post.id] : []),
  ];

  async function go() {
    if (chosen === null || why !== null) return;
    if (chosen.is === "now") return done(await steps.publishNow());
    if (chosen.is === "none") return done(await takeOff(post));
    if (chosen.is === "swap" && swapped) {
      return done(await swap(post, swapped.post, told));
    }
    if (target === null) return;
    const slot: SlotChoice = {
      at: new Date(target),
      ...(chosen.is === "slot" ? { slotId: chosen.slotId } : {}),
    };
    done(await moveTo(post, slot, told));
  }
  const done = ({ ok }: { ok: boolean }) => {
    if (ok) onClose();
  };

  const pick = (option: Option) => ({
    name: "mh-when",
    isOn: chosen !== null && keyOf(chosen) === keyOf(option),
    onPick: () => setChosen(option),
  });

  return (
    <Dialog title="When does it go out?" onClose={onClose}>
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void go();
        }}
      >
        <PublishingNotes onlyAddress />
        <div className="mh-options">
          <Group name="Free slots">
            {free.slice(0, count).map(({ at: when, slot }) => (
              <Choice
                key={when}
                {...pick({ is: "slot", at: when, slotId: slot.id })}
                hint={slot.label}
              >
                {capital(times.when(when, now))}
              </Choice>
            ))}
            {free.length === 0 && (
              <p className="text-mh-sm text-mh-ink-soft">
                There is none. Slots are set per weekday, in the{" "}
                <a className="mh-link" href={hrefOf("settings", "slots")}>
                  settings
                </a>
                .
              </p>
            )}
            {free.length > count && (
              <div>
                <Button look="quiet" onClick={() => setCount(count + OFFERED)}>
                  Show more
                </Button>
              </div>
            )}
          </Group>
          <Group name={`Times are in ${times.city}`}>
            <Choice {...pick({ is: "time" })}>Another time</Choice>
            <div className="mb-1 flex flex-wrap gap-2 pl-9.5">
              <input
                type="date"
                aria-label="Date"
                className="mh-field w-auto!"
                value={date}
                min={times.date(now)}
                onChange={({ target: field }) => {
                  setDate(field.value);
                  setChosen({ is: "time" });
                }}
              />
              <input
                type="time"
                aria-label="Time"
                className="mh-field w-auto!"
                value={time}
                onChange={({ target: field }) => {
                  setTime(field.value);
                  setChosen({ is: "time" });
                }}
              />
            </div>
            <Choice {...pick({ is: "now" })} why={notNow}>
              Now
            </Choice>
            {at !== null && (
              <Choice
                {...pick({ is: "none" })}
                hint="It stays here until it gets one."
              >
                No slot
              </Choice>
            )}
          </Group>
          {others.length > 0 && (
            <Group name="Change places with">
              {others.slice(0, OFFERED).map((item) => (
                <Choice
                  key={item.key}
                  {...pick({
                    is: "swap",
                    at: item.at,
                    otherId: item.post.id,
                  })}
                  hint={titleOf(item.post)}
                >
                  {capital(times.when(item.at, now))}
                </Choice>
              ))}
            </Group>
          )}
        </div>
        <div className="mh-plan-end">
          <div className="mh-plan-says" aria-live="polite">
            {chosen === null ? (
              <p className="text-mh-ink-soft">
                {isGone
                  ? "That time has just passed. Choose another one."
                  : at === null
                    ? "It has no slot yet."
                    : `Now it is planned for ${times.when(at, now)}. ${routeOf(state, at, room)}`}
              </p>
            ) : chosen.is === "none" ? (
              <p>It has no slot then, and nothing goes out.</p>
            ) : (
              target !== null &&
              why === null && (
                <p>
                  {capital(times.when(target, now))}:{" "}
                  {routeOf(state, target, room)}
                  {!approved && " It has to be approved by then."}
                </p>
              )
            )}
            {beside && (
              <p className="border-l-4 border-mh-pencil-line pl-3">
                “{titleOf(beside)}” is planned for the same time. Both would go
                out then.
              </p>
            )}
            {swapped && (
              <p>
                “{titleOf(swapped.post)}”{" "}
                {at === null
                  ? "has no slot then."
                  : `goes to ${times.when(at, now)} instead.`}
              </p>
            )}
            {isSent && (
              <p className="border-l-4 border-mh-red pl-3">
                {audienceSays(audiences)} An email can’t be taken back.
              </p>
            )}
            {swapped && otherAudiences.length > 0 && (
              <p className="border-l-4 border-mh-red pl-3">
                “{titleOf(swapped.post)}” is approved, so it goes out then by
                itself. {audienceSays(otherAudiences)} An email can’t be taken
                back.
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-start gap-2">
            <Button
              decides
              look="solid"
              type="submit"
              busy={isBusy || steps.isBusy}
              why={why ?? (chosen === null ? "Choose a time first." : null)}
            >
              {chosen?.is === "now"
                ? "Publish it now"
                : chosen?.is === "none"
                  ? "Take the slot away"
                  : chosen?.is === "swap"
                    ? "Change places"
                    : isSent
                      ? "Yes, send it then"
                      : "Take this time"}
            </Button>
            <Button onClick={onClose}>Cancel</Button>
          </div>
        </div>
      </form>
    </Dialog>
  );
}
