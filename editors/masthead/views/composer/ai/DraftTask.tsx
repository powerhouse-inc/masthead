/** A whole post from its brief: each part can be taken by itself. */
import type { AiDraft } from "../../../lib/newsroom.js";
import { quoted } from "../../../lib/standing.js";
import type { Field } from "../../../lib/words.js";
import { Button, Field as Input } from "../../../ui/index.js";
import { useField, useQuestions } from "../drafts.js";
import { fitting, useApply, type Change } from "./apply.js";
import { fitOf } from "./fit.js";
import {
  KeyLink,
  LookFirst,
  Privacy,
  Slip,
  Status,
  useWhyNot,
  type AiProps,
} from "./parts.js";

const PARTS: {
  field: Field;
  label: string;
  of: (draft: AiDraft) => string;
}[] = [
  { field: "title", label: "Headline", of: ({ title }) => title },
  { field: "body", label: "Text", of: ({ text }) => text },
  { field: "excerpt", label: "Summary", of: ({ excerpt }) => excerpt },
  { field: "tags", label: "Tags", of: ({ tags }) => tags.join(", ") },
];

export function DraftTask({ draft, view, follow }: AiProps) {
  const [{ draft: question }, questions] = useQuestions(draft.postId);
  const brief = useField(draft, "brief");
  const why = useWhyNot("text");
  const isAsking = question?.state === "asking";
  const write = () =>
    questions.ask("draft", { brief: brief.trim() }, draft.view().words);
  return (
    <>
      <Status
        kind="draft"
        question={question}
        questions={questions}
        doing="Writing a draft from your brief"
      />
      <Written draft={draft} view={view} follow={follow} />
      {!isAsking && (
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (why === null && brief.trim() !== "") write();
          }}
        >
          <Input
            as="textarea"
            label="Brief"
            rows={5}
            maxLength={10_000}
            value={brief}
            placeholder="What is it about, for whom, and what should they know in the end?"
            hint="It stays with the post, and is never published."
            onChange={({ target }) => draft.write("brief", target.value, brief)}
          />
          <Button
            type="submit"
            look={question ? "line" : "solid"}
            why={why ?? (brief.trim() === "" ? "Write a brief first." : null)}
          >
            {question ? "Write another draft" : "Write a draft"}
          </Button>
          <KeyLink />
        </form>
      )}
      <Privacy kind="text" />
    </>
  );
}

function Written({
  draft,
  view,
  follow,
}: Pick<AiProps, "draft" | "view" | "follow">) {
  const [{ draft: question }, questions] = useQuestions(draft.postId);
  const apply = useApply(draft, follow);
  const { value, seen, done, state } = question ?? {};
  if (!value || !done || state !== "there") return null;
  const left = PARTS.map(({ field, label, of }) => ({
    ...{ field, label, next: of(value) },
    was: seen ? (seen[field] ?? "") : null,
  })).filter(({ field, next }) => next.trim() !== "" && !done.has(field));
  if (left.length === 0) return null;
  const all = fitting(left, view.words);
  const title = quoted(view.post);
  const take = (changes: readonly Change[], says: string) =>
    apply(changes, says, () =>
      questions.settle("draft", ...changes.map(({ field }) => field)),
    );
  return (
    <div className="grid gap-3">
      {seen === null && (
        <p className="text-mh-sm">
          You asked for this before the page was loaded.
        </p>
      )}
      <LookFirst {...value} />
      {all.length > 1 && (
        <div className="flex flex-wrap gap-2">
          <Button
            look="solid"
            onClick={() => take(all, `The draft is in ${title}.`)}
          >
            {all.length === left.length ? "Apply all of it" : "Apply what fits"}
          </Button>
          <Button look="quiet" onClick={() => void questions.discard("draft")}>
            Discard all of it
          </Button>
        </div>
      )}
      {left.map((change) => {
        const { field, label, next, was } = change;
        const now = view.words[field] ?? "";
        return (
          <Slip
            key={field}
            label={label}
            text={next}
            isHeadline={field === "title"}
            now={now}
            fit={fitOf(field, was, next, now)}
            onApply={() =>
              take([change], `${label}: the suggestion is in ${title}.`)
            }
            onDiscard={() => void questions.settle("draft", field)}
          />
        );
      })}
    </div>
  );
}
