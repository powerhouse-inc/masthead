/** Which week or month it is, the way to others, and how the plan stands. */
import type { Outlook } from "../../lib/calendar.js";
import { periodName, periodWith, type Period } from "../../lib/period.js";
import { useMinute, useRoom } from "../../lib/use-newsroom.js";
import { useIsPhone } from "../../lib/use-width.js";
import type { Older } from "../../lib/use-older.js";
import { Button, IconButton, Tabs } from "../../ui/index.js";
import { OlderNote } from "./OlderNote.js";

/** For the ids of the tabs. */
export const NAME = "mh-calendar";
/** Where the link on a phone leads. */
export const SPARE = "mh-spare";

const KINDS = [
  { id: "week", label: "Week" },
  { id: "month", label: "Month" },
] as const;

export function CalendarHead({
  period,
  isPresent,
  outlook,
  older,
  nextFree,
  spare,
  onShow,
}: {
  period: Period;
  isPresent: boolean;
  outlook: Outlook;
  older: Older;
  /** How many slots are free on the next page, or null if that says nothing. */
  nextFree: number | null;
  /** How many posts have no slot, if they are out of sight. */
  spare: number;
  onShow: (period: Period) => void;
}) {
  const { times } = useRoom();
  const today = times.day(useMinute());
  const isPhone = useIsPhone();
  const { kind } = period;
  return (
    <header className="mh-calendar-head">
      <h1 aria-live="polite" className="font-mh-head text-mh-h-xl leading-none">
        {periodName(period, today, isPhone)}
      </h1>
      <div className="flex items-center gap-0.5">
        <IconButton
          icon="left"
          label={`The ${kind} before`}
          data-turns="back"
          onClick={() => onShow(periodWith(period, { by: -1 }))}
        />
        <Button
          look="quiet"
          aria-current={isPresent ? "date" : undefined}
          onClick={() => onShow(periodWith(period, { day: today }))}
        >
          Today
        </Button>
        <IconButton
          icon="right"
          label={`The ${kind} after${nextFree === null ? "" : `, ${nextFree} free ${nextFree === 1 ? "slot" : "slots"}`}`}
          data-turns="on"
          onClick={() => onShow(periodWith(period, { by: 1 }))}
        />
        {nextFree !== null && (
          <span className="mh-next-free" aria-hidden="true">
            {isPresent ? `Next ${kind}` : `The ${kind} after`}: {nextFree} free
          </span>
        )}
      </div>
      <div className="mh-calendar-note">
        <Tally outlook={outlook} />
        <OlderNote older={older} />
        {spare > 0 && (
          <button
            type="button"
            className="mh-link text-mh-sm"
            onClick={() =>
              document.getElementById(SPARE)?.scrollIntoView({ block: "start" })
            }
          >
            {spare === 1 ? "1 post has no slot" : `${spare} posts have no slot`}
          </button>
        )}
      </div>
      <div className="mh-calendar-views">
        <span className="text-mh-sm text-mh-ink-soft">
          Times in {times.city}
        </span>
        <Tabs
          label="View"
          name={NAME}
          tabs={KINDS}
          selected={kind}
          onSelect={(next) => onShow(periodWith(period, { kind: next }, today))}
        />
      </div>
    </header>
  );
}

/** What is still to come, and what the colors mean. */
function Tally({ outlook }: { outlook: Outlook }) {
  const { sure, notApproved, held, free } = outlook;
  const all = [
    { kind: "ink", count: sure, name: "will go out" },
    { kind: "held", count: held, name: "held up" },
    { kind: "pencil", count: notApproved, name: "not approved" },
    {
      kind: "free",
      count: free,
      name: "free",
    },
  ];
  return (
    <ul aria-label="Still to come" className="mh-tally">
      {all
        .filter(({ count }) => count > 0)
        .map(({ kind, count, name }) => (
          <li key={kind} title={`${count} ${name}`}>
            <i className="mh-tally-sign" data-kind={kind} />
            <b>{count}</b> <span className="mh-tally-word">{name}</span>
          </li>
        ))}
    </ul>
  );
}
