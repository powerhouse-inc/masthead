/** Remarks on the open text. Each leads to the words that it is about. */
import { useRoom } from "../../../lib/use-newsroom.js";
import type { Field } from "../../../lib/words.js";
import { Button, IconButton } from "../../../ui/index.js";
import { useQuestions } from "../drafts.js";
import { fieldName } from "../naming.js";
import { findQuote } from "./fit.js";
import {
  KeyLink,
  LookFirst,
  Privacy,
  Status,
  useWhyNot,
  type AiProps,
} from "./parts.js";

export function CheckTask({ draft, view, typed, field, onWords }: AiProps) {
  const [{ check: question }, questions] = useQuestions(draft.postId);
  const room = useRoom();
  const none = useWhyNot("text");
  const text = view.words[field] ?? "";
  const why = none ?? (text.trim() === "" ? "There is no text yet." : null);
  const { value, wish, done, state } = question ?? {};
  const about: Field = wish?.field ?? field;
  const now = view.words[about] ?? "";
  const remarks = (value?.remarks ?? [])
    .map((one, index) => ({ ...one, id: String(index) }))
    .filter(({ id }) => !done?.has(id));
  const isThere = state === "there";
  const { title, excerpt } = typed.state;
  return (
    <>
      <Status
        kind="check"
        question={question}
        questions={questions}
        doing="Reading the text against your style guide"
      />
      {isThere && value?.remarks.length === 0 && (
        <p>
          The AI has nothing to remark. That is no approval: somebody still has
          to read it.
        </p>
      )}
      {isThere && value && <LookFirst notes={value.notes} />}
      {isThere && remarks.length > 0 && (
        <ul className="grid gap-2" aria-label="Remarks">
          {remarks.map(({ id, quote, remark }) => {
            const isGone = findQuote(now, quote) === null;
            return (
              <li key={id} className="mh-remark">
                <button
                  type="button"
                  disabled={isGone}
                  onClick={() => onWords(about, quote)}
                >
                  <q dir="auto">{quote}</q>
                  <span>{remark}</span>
                  {isGone && (
                    <small>These words aren’t in the text any more.</small>
                  )}
                </button>
                <IconButton
                  icon="close"
                  label="Take this remark away"
                  onClick={() => void questions.settle("check", id)}
                />
              </li>
            );
          })}
        </ul>
      )}
      {state !== "asking" && (
        <div className="grid gap-3">
          {!isThere && (
            <p>
              Looks for what is unclear, claimed without a source or against
              your style guide in {fieldName(field, room)}. It changes nothing.
            </p>
          )}
          <Button
            look={isThere ? "line" : "solid"}
            why={why}
            onClick={() =>
              questions.ask(
                "check",
                { title, excerpt, text, field },
                view.words,
              )
            }
          >
            {isThere ? "Check it again" : "Check the text"}
          </Button>
          <KeyLink />
        </div>
      )}
      <Privacy kind="text" />
    </>
  );
}
