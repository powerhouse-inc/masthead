/** Pale examples for screens that have nothing to show yet. */
import type { ReactNode } from "react";

interface ExampleProps {
  /** `ink` is approved, and `free` a slot without a post. */
  kind?: "ink" | "free";
  children: ReactNode;
  /** When, or who. */
  note?: string;
}

/** Only to look at: nobody can press it, and it isn't read out. */
export const Example = ({ kind, children, note }: ExampleProps) => (
  <div className="mh-example" data-kind={kind} aria-hidden="true">
    {children}
    {note && <small>{note}</small>}
  </div>
);

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** What each of three weekly slots could hold. */
const WEEK: Record<string, Record<string, ExampleProps>> = {
  "10:00": {
    Tue: { kind: "ink", children: "One long read", note: "Approved" },
  },
  "12:00": {
    Thu: { children: "A quick tip", note: "In review" },
  },
  "18:00": {
    Sun: { kind: "free", children: "Free" },
  },
};

export function ExampleWeek() {
  return (
    <section aria-label="An example week">
      <p className="mt-7 text-mh-sm text-mh-ink-soft">
        With three slots, a week could look like this:
      </p>
      <div className="mh-example-week mt-2!" aria-hidden="true">
        <div className="mh-example-day" />
        {DAYS.map((day) => (
          <div key={day} className="mh-example-day">
            {day}
          </div>
        ))}
        {Object.entries(WEEK).flatMap(([clock, posts]) => [
          <div key={clock} className="mh-example-cell">
            <span className="hidden mh-phone:block!">
              {Object.keys(posts).at(0)}
            </span>
            {clock}
          </div>,
          ...DAYS.map((day) => (
            <div
              key={`${clock} ${day}`}
              className="mh-example-cell"
              data-empty={!(day in posts) || undefined}
            >
              {day in posts && <Example {...posts[day]} />}
            </div>
          )),
        ])}
      </div>
    </section>
  );
}
