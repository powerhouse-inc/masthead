/** What a module is, what it costs and what it takes. */
import type { IntegrationModule } from "../../../../integrations/types.js";
import { factsOf, notesOf } from "./guide.js";
import { Prose } from "./Prose.js";

export function Notes({ module: { notes } }: { module: IntegrationModule }) {
  const { first, more } = notesOf(notes);
  return (
    <div className="mh-notes text-mh-sm">
      {first.map((note) => (
        <p key={note}>
          <Prose text={note} />
        </p>
      ))}
      {more.length > 0 && (
        <details className="mh-more">
          <summary>
            {more.length === 1
              ? "One more thing"
              : `${more.length} more things`}{" "}
            to know
          </summary>
          <div className="mt-2 grid gap-1.75">
            {more.map((note) => (
              <p key={note}>
                <Prose text={note} />
              </p>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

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
