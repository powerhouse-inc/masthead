/** One text for each place that points to the main one, all at once. */
import { joined } from "../../../lib/time.js";
import { placesOf } from "../../../lib/places.js";
import { quoted } from "../../../lib/standing.js";
import { useRoom } from "../../../lib/use-newsroom.js";
import type { Field } from "../../../lib/words.js";
import { Button, Checkbox } from "../../../ui/index.js";
import { Counter } from "../Counter.js";
import { useAiForm, useQuestions } from "../drafts.js";
import { lengthAt } from "../use-advice.js";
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

export function TeasersTask(props: AiProps) {
  const { draft, view, typed } = props;
  const [{ teasers: question }, questions] = useQuestions(draft.postId);
  const { leftOut } = useAiForm(questions);
  const room = useRoom();
  const none = useWhyNot("text");
  const places = placesOf(typed.state).filter(({ role }) => role === "TEASER");
  const chosen = places
    .map(({ channelId }) => channelId)
    .filter((id) => !leftOut.includes(id));
  const { title, excerpt, body: text, coverId } = typed.state;
  const why =
    none ??
    (text.trim() === ""
      ? "Write the post first. The teasers are made from it."
      : chosen.length === 0
        ? "Choose at least one place."
        : null);
  if (places.length === 0) {
    return (
      <p>
        This post has no teasers. Add a place that points to the main one, and
        the AI can write a text for it.
      </p>
    );
  }
  return (
    <>
      <Status
        kind="teasers"
        question={question}
        questions={questions}
        doing="Writing the teasers"
      />
      <Written {...props} />
      {question?.state !== "asking" && (
        <div className="grid gap-3">
          <fieldset className="grid gap-2">
            <legend className="mh-label">
              From the post’s text, each within its limit
            </legend>
            {places.map(({ channelId }) => (
              <Checkbox
                key={channelId}
                label={room.channelName(channelId)}
                isOn={!leftOut.includes(channelId)}
                onChange={(isOn) =>
                  questions.fill({
                    leftOut: isOn
                      ? leftOut.filter((id) => id !== channelId)
                      : [...leftOut, channelId],
                  })
                }
              />
            ))}
          </fieldset>
          <Button
            look={question ? "line" : "solid"}
            why={why}
            onClick={() =>
              questions.ask(
                "teasers",
                {
                  ...{ title, excerpt, text, channelIds: chosen },
                  withMedia: coverId != null,
                },
                view.words,
              )
            }
          >
            {question
              ? "Write others"
              : chosen.length === 1
                ? `Write one for ${room.channelName(chosen[0])}`
                : `Write ${chosen.length} teasers`}
          </Button>
          <KeyLink />
        </div>
      )}
      <Privacy kind="text" />
    </>
  );
}

function Written({ draft, view, typed, follow }: AiProps) {
  const [{ teasers: question }, questions] = useQuestions(draft.postId);
  const room = useRoom();
  const apply = useApply(draft, follow);
  const { value, wish, seen, done, state } = question ?? {};
  if (!value || !done || state !== "there") return null;
  const { destinations } = typed.state;
  const title = quoted(view.post);
  const open = value.teasers
    .filter(
      ({ channelId }) =>
        !done.has(channelId) &&
        destinations.some((one) => one.channelId === channelId),
    )
    .map((teaser) => {
      const field: Field = `text:${teaser.channelId}`;
      const was = seen ? (seen[field] ?? "") : null;
      return { ...teaser, field, next: teaser.text, was };
    });
  const missing = (wish?.channelIds ?? []).filter(
    (id) => !value.teasers.some(({ channelId }) => channelId === id),
  );
  const all = fitting(open, view.words);
  const take = (changes: readonly Change[], says: string) =>
    apply(changes, says, () => {
      const ids = open
        .filter(({ field }) => changes.some((one) => one.field === field))
        .map(({ channelId }) => channelId);
      return questions.settle("teasers", ...ids);
    });
  /** As it would be counted in the post, with its link. */
  const lengthWith = (channelId: string, text: string) => {
    const places = destinations.map((one) =>
      one.channelId === channelId ? { ...one, text } : one,
    );
    const state = { ...typed.state, destinations: places };
    return lengthAt({ ...typed, state }, channelId, room);
  };
  if (open.length + missing.length + value.notes.length === 0) return null;
  return (
    <div className="grid gap-3">
      <LookFirst notes={value.notes} />
      {missing.length > 0 && (
        <p className="text-mh-sm">
          The AI has left out {joined(missing.map(room.channelName))}. Ask again
          for {missing.length > 1 ? "them" : "it"}.
        </p>
      )}
      {all.length > 1 && (
        <div className="flex flex-wrap gap-2">
          <Button
            look="solid"
            onClick={() => take(all, `${all.length} teasers are in ${title}.`)}
          >
            Apply all {all.length}
          </Button>
          <Button
            look="quiet"
            onClick={() => void questions.discard("teasers")}
          >
            Discard all
          </Button>
        </div>
      )}
      {open.map((teaser) => {
        const { channelId, field, next, was, gaps, newLinks } = teaser;
        const name = room.channelName(channelId);
        const now = view.words[field] ?? "";
        return (
          <Slip
            key={channelId}
            label={name}
            text={next}
            now={now}
            fit={fitOf(field, was, next, now)}
            onApply={() =>
              take([teaser], `${name} has its teaser in ${title}.`)
            }
            onDiscard={() => void questions.settle("teasers", channelId)}
          >
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-mh-sm">
              <Counter length={lengthWith(channelId, next)} />
            </div>
            <LookFirst gaps={gaps} newLinks={newLinks} />
          </Slip>
        );
      })}
    </div>
  );
}
