/** What a module is, what it costs and what it takes. */
import type { IntegrationModule } from "../../../../integrations/types.js";
import { factsOf, notesOf } from "./guide.js";
import { Prose } from "./Prose.js";

/**
 * Before connecting, the costs and limits come first. For a channel that is
 * there, they stay in the same place behind a press.
 */
export function Notes({
  module: { name, notes },
  isKnown,
}: {
  module: IntegrationModule;
  isKnown: boolean;
}) {
  if (isKnown) {
    return (
      <details className="mh-more">
        <summary>What {name} costs, and its limits</summary>
        <div className="mh-notes mt-3 text-mh-sm">
          <Lines notes={notes} />
        </div>
      </details>
    );
  }
  const { first, more } = notesOf(notes);
  return (
    <div className="mh-notes text-mh-sm">
      <Lines notes={first} />
      {more.length > 0 && (
        <details className="mh-more">
          <summary>
            {more.length === 1
              ? "One more thing"
              : `${more.length} more things`}{" "}
            to know
          </summary>
          <div className="mt-2 grid gap-1.75">
            <Lines notes={more} />
          </div>
        </details>
      )}
    </div>
  );
}

const Lines = ({ notes }: { notes: readonly string[] }) => (
  <>
    {notes.map((note) => (
      <p key={note}>
        <Prose text={note} />
      </p>
    ))}
  </>
);

export const Facts = ({ module }: { module: IntegrationModule }) => (
  <dl className="mh-facts">
    {factsOf(module).map(([name, value]) => (
      <div key={name} className="contents">
        <dt>{name}</dt>
        <dd>{value}</dd>
      </div>
    ))}
  </dl>
);
