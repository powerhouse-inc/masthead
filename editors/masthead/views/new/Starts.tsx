/** What there is of the post already: nothing, a title, a brief. */
import type { ReactNode } from "react";
import type { NewDraft, Start } from "../../lib/new-draft.js";
import { useReady, useRoom } from "../../lib/use-newsroom.js";
import { useIsPhone } from "../../lib/use-width.js";
import { Field } from "../../ui/index.js";
import { SlotIdeas } from "../composer/ai/SlotIdeas.js";
import { AiAbout, whyNoDraft } from "./AiStart.js";

export function Starts({
  draft: { start, title, brief, when },
  form,
  onChange,
}: {
  draft: NewDraft;
  form: string;
  onChange: (change: Partial<NewDraft>) => void;
}) {
  const ready = useReady();
  const room = useRoom();
  const isPhone = useIsPhone();
  const whyNoAi = whyNoDraft(ready, room);
  const hasBrief = brief.trim() !== "";
  const slot = when.kind === "at" ? when : null;
  const card = (id: Start, name: string, about: ReactNode, isOff = false) => (
    <label className="mh-choice">
      <input
        type="radio"
        className="sr-only"
        name="start"
        form={form}
        checked={start === id}
        disabled={isOff}
        onChange={() => onChange({ start: id })}
      />
      <b className="font-semibold">{name}</b>
      {about}
    </label>
  );
  return (
    <fieldset className="grid min-w-0 gap-2">
      <legend className="mh-label">How do you want to start?</legend>
      {slot && slot.slotId !== null && (
        <SlotIdeas
          key={`${slot.at} ${slot.slotId}`}
          slot={{ at: new Date(slot.at), slotId: slot.slotId }}
          presetId={
            room.publication.slots.find(({ id }) => id === slot.slotId)
              ?.presetId ?? null
          }
          mayPlan={false}
          onPick={({ title, brief }) =>
            onChange({ title, brief, start: whyNoAi ? "brief" : "ai" })
          }
        />
      )}
      {card(
        "blank",
        "Blank",
        <small>
          An empty page and a cursor.
          {start === "blank" && hasBrief && " Your brief comes along."}
        </small>,
      )}
      {card(
        "brief",
        "From a brief",
        <small>
          Write down what it is about. Whoever writes sees it next to the text.
        </small>,
      )}
      {start !== "blank" && (
        <Field
          as="textarea"
          label="Brief"
          hideLabel
          rows={5}
          hint={isPhone ? undefined : "Ctrl Enter starts writing."}
          autoFocus={!hasBrief}
          placeholder="Zips. Why the slider fails before the teeth, how to check, how to squeeze it back with pliers."
          value={brief}
          onChange={(event) => onChange({ brief: event.target.value })}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey)) {
              return;
            }
            event.preventDefault();
            const target = document.getElementById(form);
            if (target instanceof HTMLFormElement) target.requestSubmit();
          }}
        />
      )}
      {card(
        "ai",
        "Write a draft with AI",
        <AiAbout why={whyNoAi} room={room} />,
        whyNoAi !== null,
      )}
      <div className="mt-2">
        <Field
          label="Title, if you have one"
          form={form}
          autoComplete="off"
          enterKeyHint="go"
          value={title}
          onChange={(event) => onChange({ title: event.target.value })}
        />
      </div>
    </fieldset>
  );
}
