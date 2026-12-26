/** When the post goes out: a slot, any other time, now, or not at all. */
import { useState, type ReactNode } from "react";
import { can } from "../../../../lib/roles.js";
import { freeSlots } from "../../lib/gaps.js";
import type { PostDoc, SlotChoice } from "../../lib/newsroom.js";
import { hrefOf } from "../../lib/place.js";
import { routeOf } from "../../lib/route.js";
import { comingUp, runSheet } from "../../lib/runsheet.js";
import {
  isApproved,
  missedSlotOf,
  slotOf,
  titleOf,
} from "../../lib/standing.js";
import { capital } from "../../lib/time.js";
import {
  useAct,
  useMinute,
  useReady,
  useRoom,
} from "../../lib/use-newsroom.js";
import { usePlan } from "../../lib/use-plan.js";
import { Button, Dialog } from "../../ui/index.js";
import type { Draft } from "./draft.js";
import { audienceSays, audiencesOf } from "./step.js";
import { useSteps } from "./use-steps.js";

/** What somebody can choose, by a name for the list. */
type Option =
  | { is: "slot"; at: number; slotId: string }
  | { is: "time" }
  | { is: "now" }
  | { is: "none" }
  | { is: "swap"; at: number; otherId: string };

const keyOf = (option: Option) =>
  "at" in option ? `${option.is} ${option.at}` : option.is;

/** So many free slots at first. */
const OFFERED = 6;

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

export function Plan({
  draft,
  post,
  onClose,
}: {
  draft: Draft;
  post: PostDoc;
  onClose: () => void;
}) {
  const { posts, actions } = useReady();
  const room = useRoom();
  const now = useMinute();
  const { moveTo, takeOff, isBusy } = usePlan();
  const { act, isBusy: isSwapping } = useAct();
  const steps = useSteps(draft);
  const { state } = post;
  const { times } = room;
  const at = missedSlotOf(state, room.rules) === null ? slotOf(state) : null;
  const [count, setCount] = useState(OFFERED);
  const [chosen, setChosen] = useState<Option | null>(null);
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
  const whyNotNow = !approved ? "Only an approved post can go out now." : null;
  const isPast = chosen?.is === "time" && typed !== null && typed <= now;
  const why =
    chosen === null
      ? null
      : chosen.is === "time" && typed === null
        ? "Enter a date and a time."
        : isPast
          ? "This time has passed. Choose a later one."
          : null;
  const audiences = audiencesOf(state, room);
  const isSent = audiences.length > 0 && approved && target !== null;

  async function go() {
    if (chosen === null || why !== null) return;
    if (chosen.is === "now") return done(await steps.publishNow());
    if (chosen.is === "none") return done(await takeOff(post));
    if (chosen.is === "swap") {
      const { otherId } = chosen;
      return done(
        await act(() => actions.swapSlots(post.id, otherId), {
          done: "They have changed places.",
          undo:
            at === null ? undefined : () => actions.swapSlots(post.id, otherId),
        }),
      );
    }
    if (target === null) return;
    const slot: SlotChoice = {
      at: new Date(target),
      ...(chosen.is === "slot" ? { slotId: chosen.slotId } : {}),
    };
    done(await moveTo(post, slot));
  }
  const done = ({ ok }: { ok: boolean }) => {
    if (ok) onClose();
  };

  const pick = (option: Option) => ({
    name: "mh-when",
    isOn: chosen !== null && keyOf(chosen) === keyOf(option),
    onPick: () => setChosen(option),
  });
  const swapped = others.find(
    (item) => chosen?.is === "swap" && item.post.id === chosen.otherId,
  );

  return (
    <Dialog title="When does it go out?" onClose={onClose}>
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void go();
        }}
      >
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
                onFocus={() => setChosen({ is: "time" })}
                onChange={({ target: field }) => setDate(field.value)}
              />
              <input
                type="time"
                aria-label="Time"
                className="mh-field w-auto!"
                value={time}
                onFocus={() => setChosen({ is: "time" })}
                onChange={({ target: field }) => setTime(field.value)}
              />
            </div>
            <Choice {...pick({ is: "now" })} why={whyNotNow}>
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
        <div
          className="grid gap-2 border-t-[1.5px] border-mh-rule pt-4"
          aria-live="polite"
        >
          {chosen === null ? (
            <p className="text-mh-ink-soft">
              {at === null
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
        </div>
        <div className="flex flex-wrap items-start gap-2">
          <Button
            look="solid"
            type="submit"
            busy={isBusy || isSwapping || steps.isBusy}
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
      </form>
    </Dialog>
  );
}

const Group = ({ name, children }: { name: string; children: ReactNode }) => (
  <fieldset className="min-w-0">
    <legend className="mh-label">{name}</legend>
    <div className="grid gap-1">{children}</div>
  </fieldset>
);

function Choice({
  name,
  isOn,
  onPick,
  hint,
  why = null,
  children,
}: {
  name: string;
  isOn: boolean;
  onPick: () => void;
  hint?: string | null;
  /** Why it can't be chosen now. */
  why?: string | null;
  children: ReactNode;
}) {
  return (
    <label className="mh-choice" data-off={why !== null || undefined}>
      <input
        type="radio"
        name={name}
        checked={isOn}
        disabled={why !== null}
        onChange={onPick}
      />
      <span className="min-w-0">
        <span className="block">{children}</span>
        {(why ?? hint) && (
          <small className="block text-mh-xs wrap-anywhere text-mh-ink-soft">
            {why ?? hint}
          </small>
        )}
      </span>
    </label>
  );
}
