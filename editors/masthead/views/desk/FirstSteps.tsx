/** For admins of a new publication, until it is done or put away. */
import { flushSync } from "react-dom";
import {
  firstSteps,
  usePutAway,
  type FirstStep,
} from "../../lib/first-steps.js";
import { hrefOf } from "../../lib/place.js";
import { useReady, useRoom } from "../../lib/use-newsroom.js";
import { Button, Icon } from "../../ui/index.js";

const STEPS: Record<
  FirstStep["id"],
  { title: string; text: string; href: string }
> = {
  channel: {
    title: "Connect a channel",
    text: "The blog is there already. Add where else your readers are.",
    href: hrefOf("integrations"),
  },
  slot: {
    title: "Add a slot",
    text: "A time each week at which something goes out. One is enough to start.",
    href: hrefOf("settings", "slots"),
  },
  colleague: {
    title: "Add a colleague",
    text: "Nothing goes out unless somebody else has approved it.",
    href: hrefOf("settings", "members"),
  },
  post: {
    title: "Write the first post",
    text: "Choose where it goes, then start with an idea or a draft.",
    href: hrefOf("new"),
  },
};

export function FirstSteps() {
  const { posts, publication, me } = useReady();
  const room = useRoom();
  const steps = firstSteps(posts, room);
  const [isAway, putAway] = usePutAway(publication.id, me.id);
  if (isAway || steps.length === 0) return null;
  // Whoever approves their own words needs nobody for that.
  const mayAlone = room.rules.allowSelfApproval;
  return (
    <section aria-labelledby="mh-first" className="mx-(--mh-gutter) mt-8">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="mh-first" className="mh-hl text-mh-h-lg">
          What to do first
        </h2>
        <Button
          look="quiet"
          onClick={() => {
            // The button goes with the list, so the focus needs a new place.
            flushSync(putAway);
            document.getElementById("mh-needs")?.focus();
          }}
        >
          Put this away
        </Button>
      </div>
      <ol className="mh-first">
        {steps.map(({ id, isDone }, index) => {
          const { title, text, href } = STEPS[id];
          return (
            <li key={id} data-done={isDone || undefined}>
              <span className="mh-first-mark" aria-hidden="true">
                {isDone ? <Icon name="check" /> : index + 1}
              </span>
              <div>
                <h3 className="font-semibold">
                  {isDone ? (
                    <>
                      {title}
                      <span className="sr-only">, done</span>
                    </>
                  ) : (
                    <a className="mh-link" href={href}>
                      {title}
                    </a>
                  )}
                </h3>
                <p className="text-mh-sm text-mh-ink-soft">
                  {id === "colleague" && mayAlone
                    ? "Somebody who reads along. You can also go on alone."
                    : text}
                </p>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
