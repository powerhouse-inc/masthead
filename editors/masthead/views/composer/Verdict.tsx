/** Asking for a review, and answering one. */
import { useState } from "react";
import { happenedTo } from "../../lib/happened.js";
import { slotOf, turnOf } from "../../lib/standing.js";
import { capital } from "../../lib/time.js";
import { useMinute, useRoom } from "../../lib/use-newsroom.js";
import { noWay } from "../../lib/waiting.js";
import { Button } from "../../ui/index.js";
import { AskForm } from "../desk/AskForm.js";
import { Quote } from "../desk/Row.js";
import { isStuck } from "./draft.js";
import { newsSays } from "./naming.js";
import { useRemembered } from "./remember.js";
import type { ReviewPartProps } from "./ReviewPart.js";
import {
  audienceSays,
  audiencesOf,
  maySubmit,
  obstaclesOf,
  whyNotApprove,
  withoutApproval,
} from "./step.js";
import type { Question } from "./Sure.js";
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
          {obstacles.map(({ channelId, text }) => (
            <li key={text}>
              <button
                type="button"
                className="mh-link text-left font-normal!"
                onClick={() => onGo(channelId)}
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

/** Yes or no to exactly the text on the screen. */
export function Judge({
  draft,
  view,
  typed,
  problems,
  steps,
  onAsk,
  isShort = false,
}: ReviewPartProps & {
  steps: Steps;
  onAsk: (question: Question) => void;
  /** Only the button, where the rest stands elsewhere. */
  isShort?: boolean;
}) {
  const { post, news } = view;
  const { state } = post;
  const room = useRoom();
  const now = useMinute();
  const [isAsking, setAsking] = useState(false);
  const words = useRemembered(post.id, "change");
  const whyNot = whyNotApprove(state, room);
  const obstacles = obstaclesOf(typed.state, problems, room);
  const isLate = withoutApproval(state, room, now);
  const why =
    whyNot ??
    (news.length > 0
      ? "Read what is new first."
      : view.saving.is === "clash"
        ? "Choose between the two versions of the text first."
        : null);

  const audiences = audiencesOf(state, room);
  const at = slotOf(state);
  const approve = () => {
    if (audiences.length === 0 || at === null) {
      return void steps.approve();
    }
    onAsk({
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
      act: () => void steps.approve(),
    });
  };
  const button = (
    <Button
      look="solid"
      busy={steps.isBusy}
      busyLabel="Approving"
      why={why}
      onClick={approve}
    >
      Approve
    </Button>
  );
  if (isShort) return button;

  const blocked = noWay(state, room);
  return (
    <>
      <p>
        {blocked ?? turnOf(state, room)} {isLate}
      </p>
      {obstacles.length > 0 && (
        <p className="border-l-4 border-mh-red pl-3 text-mh-sm">
          Approved like this, not all of it could go out. {obstacles[0].text}
        </p>
      )}
      {news.length > 0 && whyNot === null && (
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
      {isAsking ? (
        <AskForm
          read={post}
          isGone={whyNot !== null}
          text={words}
          send={(comment) => steps.askForChanges(comment)}
          onCancel={() => setAsking(false)}
          onEnd={() => setAsking(false)}
        />
      ) : (
        <>
          {button}
          {whyNot === null && (
            <Button onClick={() => setAsking(true)}>Ask for changes</Button>
          )}
        </>
      )}
      {isAsking && whyNot !== null && (
        <p role="alert" className="text-mh-sm">
          {happenedTo(state, room)}
        </p>
      )}
    </>
  );
}
