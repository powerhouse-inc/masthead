/** The review beside the text: who approved what, and what can happen next. */
import { memo, useState, type ReactNode } from "react";
import type { Problem } from "../../../../lib/compose.js";
import { can } from "../../../../lib/roles.js";
import { happenedTo } from "../../lib/happened.js";
import type { PostDoc } from "../../lib/newsroom.js";
import { routeOf } from "../../lib/route.js";
import { missedSlotOf, slotOf, turnOf } from "../../lib/standing.js";
import { capital } from "../../lib/time.js";
import { useMinute, useRoom } from "../../lib/use-newsroom.js";
import { noWay } from "../../lib/waiting.js";
import { Button } from "../../ui/index.js";
import { AskForm } from "../desk/AskForm.js";
import { Quote } from "../desk/Row.js";
import type { Draft, DraftView } from "./draft.js";
import { Ledger } from "./Ledger.js";
import { newsSays } from "./naming.js";
import { Notes } from "./Notes.js";
import { useRemembered } from "./remember.js";
import {
  audienceSays,
  audiencesOf,
  maySubmit,
  obstaclesOf,
  stepOf,
  whyNotApprove,
  withoutApproval,
} from "./step.js";
import { Sure, type Question } from "./Sure.js";
import { useSteps, type Steps } from "./use-steps.js";

export interface ReviewPartProps {
  draft: Draft;
  view: DraftView;
  /** As it is on the screen, for what still stands in the way. */
  typed: PostDoc;
  problems: readonly Problem[];
  whose: string | null;
  onWhose: (person: string | null) => void;
  /** Goes to the place, or to the post itself. */
  onGo: (channelId: string | null) => void;
  /** Opens the choice of a slot. */
  onPlan: () => void;
  /** Where it is, once it is on its way. */
  children?: ReactNode;
}

export const ReviewPart = memo(function ReviewPart(props: ReviewPartProps) {
  const { draft, view, whose, onWhose, children } = props;
  const { post } = view;
  const { status, reviews } = post.state;
  const isOut = status === "PUBLISHING" || status === "PUBLISHED";
  return (
    <div className="mh-sign">
      {children}
      <div>
        <h2 className="font-semibold">Who approved whose words</h2>
        {reviews.length === 0 && status !== "IN_REVIEW" && !isOut ? (
          <p className="mt-2 text-mh-sm text-mh-ink-soft">
            Nobody has read it yet. Blue and black begin with the first review.
          </p>
        ) : (
          <Ledger state={post.state} whose={whose} onWhose={onWhose} />
        )}
      </div>
      {!isOut && <Next key={draft.postId} {...props} />}
      <Notes post={post} />
    </div>
  );
});

function Next(props: ReviewPartProps) {
  const { draft, view, typed, problems, onPlan } = props;
  const { post } = view;
  const { state } = post;
  const room = useRoom();
  const steps = useSteps(draft);
  const [question, setQuestion] = useState<Question | null>(null);
  const mayBack = maySubmit(post, room);
  const { name } = room.publication;

  const back = (state.status === "IN_REVIEW" || state.status === "APPROVED") &&
    mayBack && (
      <Button
        look="quiet"
        onClick={() =>
          state.status === "APPROVED"
            ? setQuestion({
                title: "Take it back to draft?",
                says: (
                  <p>
                    It doesn’t go out then, and needs another review before it
                    can.
                  </p>
                ),
                yes: "Take it back",
                act: () => void steps.withdraw(),
              })
            : void steps.withdraw()
        }
      >
        Take it back to draft
      </Button>
    );
  const mayPlan = can(room.me.role, "schedule", false);
  const at = slotOf(state);
  const obstacles = obstaclesOf(typed.state, problems, room);

  const box = (() => {
    switch (stepOf(state, room)) {
      case "submit":
        return <Submit {...props} steps={steps} />;
      case "judge":
      case "wait":
        return (
          <>
            <Judge {...props} steps={steps} onAsk={setQuestion} />
            {back}
          </>
        );
      case "resubmit":
        return (
          <>
            <p>
              The review rules of {name} have become stricter since it was
              approved, so it stays here until it is approved again.
            </p>
            {mayBack && (
              <Button
                look="solid"
                busy={steps.isBusy}
                onClick={() => void steps.resubmit()}
              >
                Send it to review again
              </Button>
            )}
          </>
        );
      case "approved": {
        const isMissed = missedSlotOf(state, room.rules) !== null;
        return (
          <>
            {obstacles.length > 0 && (
              <p className="border-l-4 border-mh-red pl-3 text-mh-sm">
                {obstacles[0].text} Once it is on its way, neither its title nor
                a description can be changed any more.
              </p>
            )}
            <p>
              {turnOf(state, room)}{" "}
              {isMissed
                ? "Its slot has passed, so it needs a new one. The approval still counts."
                : at === null
                  ? "It goes out as soon as it has a slot."
                  : routeOf(state, at, room)}
            </p>
            {mayPlan ? (
              <Button
                look={at === null || isMissed ? "solid" : "line"}
                onClick={onPlan}
              >
                {at === null || isMissed
                  ? "Choose a slot"
                  : "Move it, or publish it now"}
              </Button>
            ) : (
              at === null && (
                <p className="text-mh-sm text-mh-ink-soft">
                  An editor chooses the slot.
                </p>
              )
            )}
            {back}
          </>
        );
      }
      case "restore":
        return (
          <>
            <p>Archived. The text is kept as it was, and nothing goes out.</p>
            {can(room.me.role, "archive", false) && (
              <Button busy={steps.isBusy} onClick={() => void steps.restore()}>
                Restore it
              </Button>
            )}
          </>
        );
      case "out":
        return null;
    }
  })();
  return (
    <div className="mh-do">
      {box}
      {question && (
        <Sure question={question} onClose={() => setQuestion(null)} />
      )}
    </div>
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
      ? "Read what is new first. It stands above the text."
      : view.saving.is === "clash"
        ? "Choose between the two versions of the text first."
        : null);

  const audiences = audiencesOf(state, room);
  const approve = () => {
    if (audiences.length === 0 || slotOf(state) === null) {
      return void steps.approve();
    }
    onAsk({
      title: "This goes to people’s inboxes",
      says: (
        <>
          <p>{audienceSays(audiences)} An email can’t be taken back.</p>
          <p>{turnOf(state, room)}</p>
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
          <button type="button" className="mh-link" onClick={draft.read}>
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
