/** Two versions of the same words, side by side. Only a person can decide. */
import type { ReactNode } from "react";
import { capital } from "../../lib/time.js";
import { useRoom } from "../../lib/use-newsroom.js";
import type { Field } from "../../lib/words.js";
import { Button, useToaster } from "../../ui/index.js";
import type { Draft, DraftView } from "./draft.js";
import type { Choice, Clash } from "./merge.js";
import { fieldName, namesOf } from "./naming.js";
import { CopyButton } from "./Notices.js";
import { writersOf } from "./news.js";
import { quoted } from "../../lib/standing.js";

export function Clashes({
  draft,
  view,
  field,
}: {
  draft: Draft;
  view: DraftView;
  field: Field;
}) {
  const room = useRoom();
  const merged = view.clashes.get(field);
  if (!merged) return null;
  const { clashes, base, joins } = merged;
  const who = namesOf(writersOf(field, base, view.post), room);
  return (
    <section
      role="alert"
      data-clash={field}
      className="mb-5 grid gap-4 border-[1.5px] border-mh-red bg-mh-red-wash p-4"
    >
      <h2 className="font-semibold">
        {capital(who)} changed {fieldName(field, room)} at the same time, in{" "}
        {clashes.length === 1 ? "the same place" : "the same places"} as you.
        Nothing is lost. Choose what stays:
      </h2>
      {clashes.map((clash) => (
        <Both
          key={`${clash.mine} ${clash.theirs}`}
          clash={clash}
          theirName={capital(who)}
          title={quoted(view.post)}
          mayKeepBoth={joins !== "line"}
          onChoose={(choice) => draft.settle(field, clash, choice)}
        />
      ))}
    </section>
  );
}

function Both({
  clash: { mine, theirs },
  theirName,
  title,
  mayKeepBoth,
  onChoose,
}: {
  clash: Clash;
  theirName: string;
  title: string;
  mayKeepBoth: boolean;
  /** Ends in the way back, or in null if it isn't there like this any more. */
  onChoose: (choice: Choice) => (() => void) | null;
}) {
  const { say } = useToaster();
  const choose = (choice: Choice, text: string) => {
    const undo = onChoose(choice);
    say(
      undo
        ? { text, undo }
        : {
            text: `${title}: One of the two has just changed. Read them again, then choose.`,
            isRefusal: true,
          },
    );
  };
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,230px),1fr))] gap-3">
      <Version name="Yours" text={mine} none="You took it out.">
        <Button onClick={() => choose("mine", `Yours stays in ${title}.`)}>
          Keep mine
        </Button>
      </Version>
      <Version
        name={`${theirName}’s`}
        text={theirs}
        none={`${theirName} took it out.`}
      >
        <Button
          onClick={() => choose("theirs", `${theirName}’s stays in ${title}.`)}
        >
          Take {theirName}’s
        </Button>
        {theirs && <CopyButton text={theirs} />}
      </Version>
      {mayKeepBoth && mine && theirs && (
        <div className="col-span-full">
          <Button
            look="quiet"
            onClick={() => choose("both", `Both are in ${title} now.`)}
          >
            Keep both, one after the other
          </Button>
        </div>
      )}
    </div>
  );
}

const Version = ({
  name,
  text,
  none,
  children,
}: {
  name: string;
  text: string;
  none: string;
  children: ReactNode;
}) => (
  <div className="flex min-w-0 flex-col gap-2 bg-mh-paper p-3">
    <h3 className="text-mh-sm font-semibold">{name}</h3>
    <p className="max-h-60 flex-1 overflow-y-auto wrap-anywhere whitespace-pre-wrap">
      {text || <span className="text-mh-ink-soft">{none}</span>}
    </p>
    <div className="flex flex-wrap gap-2">{children}</div>
  </div>
);
