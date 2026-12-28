/** Another version of the marked words, or of the whole text. */
import { countWords } from "../../../lib/count-words.js";
import { quoted } from "../../../lib/standing.js";
import { useRoom } from "../../../lib/use-newsroom.js";
import { capital } from "../../../lib/time.js";
import { Button, Chip, Field as Input } from "../../../ui/index.js";
import { useAiForm, useField, useQuestions } from "../drafts.js";
import { fieldName } from "../naming.js";
import { useApply } from "./apply.js";
import { fitOf, withPart } from "./fit.js";
import {
  KeyLink,
  LookFirst,
  Privacy,
  Slip,
  Status,
  useWhyNot,
  type AiProps,
} from "./parts.js";
import { useMarked } from "./use-marked.js";

const READY = [
  { label: "Shorter", says: "Make it shorter, by about a third." },
  { label: "Plainer", says: "Say it in plainer words and shorter sentences." },
  { label: "More lively", says: "Make it more lively, without exaggerating." },
];

export function RewriteTask(props: AiProps) {
  const { draft, field, input } = props;
  const [{ rewrite: question }, questions] = useQuestions(draft.postId);
  const { instruction } = useAiForm(questions);
  const text = useField(draft, field);
  const marked = useMarked(input);
  const room = useRoom();
  const none = useWhyNot("text");
  const why = none ?? (text.trim() === "" ? "Write something first." : null);
  const part = marked && text.slice(...marked);
  const words = countWords(part ?? text);
  const ask = (how: string) =>
    questions.ask(
      "rewrite",
      {
        ...{ text, selection: part, instruction: how },
        ...{ field, from: marked?.[0] ?? 0 },
      },
      draft.view().words,
    );
  return (
    <>
      <Status
        kind="rewrite"
        question={question}
        questions={questions}
        doing="Rewriting it"
      />
      <Rewritten {...props} />
      {question?.state !== "asking" && (
        <div className="grid gap-3">
          <p>
            {part === null ? (
              <>
                <b className="font-semibold">
                  {capital(fieldName(field, room))}, all of it
                </b>
                : {words} {words === 1 ? "word" : "words"}. Mark some words in
                it to change only those.
              </>
            ) : (
              <>
                <b className="font-semibold">
                  {words === 1 ? "The word" : `The ${words} words`} that you
                  marked
                </b>{" "}
                in {fieldName(field, room)}.
              </>
            )}
          </p>
          <div
            role="group"
            aria-label="How should it change?"
            className="flex flex-wrap gap-2"
          >
            {READY.map(({ label, says }) => (
              <Chip
                key={label}
                onClick={() => {
                  if (why === null) ask(says);
                }}
              >
                {label}
              </Chip>
            ))}
          </div>
          <form
            className="grid gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              const how = instruction.trim();
              if (why === null && how !== "") ask(how);
            }}
          >
            <Input
              label="Or say it yourself"
              maxLength={2000}
              value={instruction}
              placeholder="For somebody who has never held a needle"
              onChange={({ target }) =>
                questions.fill({ instruction: target.value })
              }
            />
            <Button
              type="submit"
              why={
                why ??
                (instruction.trim() === "" ? "Say how it should change." : null)
              }
            >
              Rewrite it
            </Button>
            <KeyLink />
          </form>
        </div>
      )}
      <Privacy kind="text" />
    </>
  );
}

function Rewritten({ draft, view, follow }: AiProps) {
  const [{ rewrite: question }, questions] = useQuestions(draft.postId);
  const room = useRoom();
  const apply = useApply(draft, follow);
  const { value, wish, state } = question ?? {};
  if (!value || state !== "there") return null;
  if (!wish) {
    return (
      <Slip
        label="The other version"
        text={value.text.trim()}
        fit="unknown"
        onApply={() => undefined}
        onDiscard={() => void questions.discard("rewrite")}
      >
        <LookFirst {...value} />
      </Slip>
    );
  }
  const { field, from, text: was, selection } = wish;
  const next = withPart(was, from, selection, value.text);
  const now = view.words[field] ?? "";
  const name = fieldName(field, room);
  const fit = fitOf(field, was, next, now);
  return (
    <Slip
      label={
        selection === null
          ? `${capital(name)}, rewritten`
          : `Your words in ${name}, rewritten`
      }
      text={value.text.trim()}
      now={fit === "changed" ? now : (selection ?? now)}
      fit={fit}
      onApply={() =>
        apply(
          [{ field, next, was }],
          `The other version is in ${quoted(view.post)}.`,
          () => questions.discard("rewrite"),
        )
      }
      onDiscard={() => void questions.discard("rewrite")}
    >
      <LookFirst {...value} />
    </Slip>
  );
}
