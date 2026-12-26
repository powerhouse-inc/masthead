/** Asking for a review, and answering one. */
import { useId } from "react";
import { audienceSays, audiencesOf } from "../../lib/audience.js";
import { whyImagesWait } from "../../lib/outside.js";
import { slotOf, turnOf } from "../../lib/standing.js";
import { capital } from "../../lib/time.js";
import { useMinute, useRoom } from "../../lib/use-newsroom.js";
import { mayAsk, whyNotMine } from "../../lib/verdicts.js";
import { noWay } from "../../lib/waiting.js";
import { newSays, readSays } from "../../lib/what-is-new.js";
import { Button } from "../../ui/index.js";
import { Started } from "../desk/AskForm.js";
import { Quote } from "../desk/Row.js";
import { isStuck } from "./draft.js";
import { newsSays } from "./naming.js";
import type { ReviewPartProps } from "./ReviewPart.js";
import { maySubmit, obstaclesOf, withoutApproval } from "./step.js";
import type { Question } from "./Sure.js";
import { useToRead } from "./use-reading.js";
import type { Steps } from "./use-steps.js";

/** What is typed and not saved isn't what the review or the slot is about. */
export function NotPart({ view: { saving } }: Pick<ReviewPartProps, "view">) {
  return (
    isStuck(saving) && (
      <p className="border-l-4 border-mh-red pl-3 text-mh-sm">
        <b className="font-semibold">Your last change isn’t part of this.</b> It
        isn’t saved yet.
      </p>
    )
  );
}

/** Asking for a review, or what has to change before. */
export function Submit({
  view,
  typed,
  problems,
  steps,
  onGo,
}: ReviewPartProps & { steps: Steps }) {
  const room = useRoom();
  const { state } = view.post;
  const request = state.reviews.findLast(
    ({ verdict }) => verdict === "REQUEST_CHANGES",
  );
  const isAgain = state.status === "CHANGES_REQUESTED";
  const obstacles = obstaclesOf(typed.state, problems, room);
  const isOpen = view.saving.is === "clash";
  if (!maySubmit(view.post, room)) {
    const author = state.author
      ? room.shortName(state.author.id)
      : "its author";
    return (
      <p className="text-mh-ink-soft">
        It isn’t finished. {capital(author)} and editors can ask for a review.
      </p>
    );
  }
  return (
    <>
      {isAgain && request ? (
        <div>
          <b className="font-semibold text-mh-red">
            {capital(room.shortName(request.reviewer.id))} asked for a change
          </b>
          {request.comment && <Quote>{request.comment}</Quote>}
        </div>
      ) : (
        <p>
          {state.returnReason
            ? `It was approved before, but it came back: ${state.returnReason}`
            : "Someone else has to approve it before it can go out."}
        </p>
      )}
      <Button
        look="solid"
        busy={steps.isBusy}
        busyLabel="Asking"
        why={
          isOpen
            ? "Choose between the two versions of the text first."
            : obstacles.length > 0
              ? "Not ready yet:"
              : null
        }
        onClick={() => void steps.submit()}
      >
        {isAgain ? "Ask for review again" : "Ask for review"}
      </Button>
      {obstacles.length > 0 && (
        <ul className="grid gap-1.5 text-mh-sm">
          {obstacles.map(({ goal, text }) => (
            <li key={text}>
              <button
                type="button"
                className="mh-link text-left font-normal!"
                onClick={() => onGo(goal)}
              >
                {text}
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export interface JudgeProps extends Pick<
  ReviewPartProps,
  "draft" | "view" | "typed" | "problems" | "reading"
> {
  steps: Steps;
  /** Puts one more question before something that can't be taken back. */
  onSure: (question: Question) => void;
}

/**
 * The button that approves exactly the text on the screen, for `Judge` and to
 * stand alone. **Nobody gets it before everything new has been on their screen**:
 * as long as something hasn't, the button in its place leads there. And nobody
 * can press it while something has come in that they haven't looked at.
 */
export function Approve({
  view,
  reading,
  steps,
  onSure,
  describedBy,
  onApproved,
}: Omit<JudgeProps, "draft" | "typed" | "problems"> & {
  /** What says what it covers. */
  describedBy: string;
  onApproved?: () => void;
}) {
  const { post, news } = view;
  const { state } = post;
  const room = useRoom();
  const now = useMinute();
  const toRead = useToRead(reading);
  const isClash = view.saving.is === "clash";
  // What has just come in isn't among what is to be read before the next pause.
  const isBehind = reading.foreign !== view.foreign;
  const whyNot = whyNotMine(state, room);
  const why =
    whyNot ??
    (news.length > 0 || isBehind
      ? "Read what is new first."
      : isClash
        ? "Choose between the two versions of the text first."
        : whyImagesWait(post));
  if (toRead && whyNot === null && news.length === 0 && !isClash) {
    return (
      <Button
        look="solid"
        aria-describedby={describedBy}
        // It stands there a moment longer than there is something to read.
        onClick={reading.goOn}
      >
        {readSays(toRead.part, toRead)}
      </Button>
    );
  }

  const approve = async () => {
    if ((await steps.approve()).ok) onApproved?.();
  };
  const audiences = audiencesOf(state, room);
  const at = slotOf(state);
  const ask = () => {
    if (audiences.length === 0 || at === null) return void approve();
    onSure({
      title: "This goes to people’s inboxes",
      says: (
        <>
          <p>{audienceSays(audiences)} An email can’t be taken back.</p>
          <p>
            Once everybody it takes has approved it, it goes out{" "}
            {room.times.whenAt(at, now)}.
          </p>
        </>
      ),
      yes: "Approve it",
      act: () => void approve(),
    });
  };
  return (
    <Button
      look="solid"
      aria-describedby={describedBy}
      busy={steps.isBusy}
      busyLabel="Approving"
      why={why}
      onClick={ask}
    >
      Approve
    </Button>
  );
}

/** Yes or no to exactly the text on the screen. */
export function Judge({
  onAsk,
  started,
  ...props
}: JudgeProps & {
  /** Opens the form for what should change. */
  onAsk: () => void;
  /** What somebody has begun to write in it, and a way to throw it away. */
  started: [words: string, set: (words: string) => void];
}) {
  const { draft, view, typed, problems, reading } = props;
  const { post, news } = view;
  const { state } = post;
  const room = useRoom();
  const now = useMinute();
  const covers = useId();
  const [words, setWords] = started;
  const isMine = whyNotMine(state, room) === null;
  const obstacles = obstaclesOf(typed.state, problems, room);
  return (
    <>
      <p>
        {noWay(state, room) ?? turnOf(state, room)}{" "}
        {withoutApproval(state, room, now)}
      </p>
      {obstacles.length > 0 && (
        <p className="border-l-4 border-mh-red pl-3 text-mh-sm">
          Approved like this, not all of it could go out. {obstacles[0].text}
        </p>
      )}
      {news.length > 0 && isMine && (
        <p className="border-l-4 border-mh-pencil-line pl-3 text-mh-sm">
          {newsSays(news, room, state)}{" "}
          <button
            type="button"
            className="mh-link"
            onClick={() => draft.read(news)}
          >
            I’ve read it
          </button>
        </p>
      )}
      {isMine && <Started words={words} />}
      <p id={covers} className="sr-only">
        {newSays(reading.news)}
      </p>
      <Approve
        {...props}
        describedBy={covers}
        onApproved={() => setWords("")}
      />
      {mayAsk(state, room) && (
        <Button onClick={onAsk}>
          {words.trim() ? "Go on writing" : "Ask for changes"}
        </Button>
      )}
    </>
  );
}
