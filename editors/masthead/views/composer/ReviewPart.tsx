/** The review beside the text: who approved what, and what can happen next. */
import { memo, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import type { Problem } from "../../../../lib/compose.js";
import { can } from "../../../../lib/roles.js";
import { happenedTo } from "../../lib/happened.js";
import { isMarked } from "../../lib/ink.js";
import type { Answering, PostDoc } from "../../lib/newsroom.js";
import { routeOf } from "../../lib/route.js";
import { missedSlotOf, slotOf, turnOf } from "../../lib/standing.js";
import { useFocusKeeper } from "../../lib/use-focus-keeper.js";
import { useRoom } from "../../lib/use-newsroom.js";
import { mayAsk } from "../../lib/verdicts.js";
import { Button, useSure } from "../../ui/index.js";
import { AskForm } from "../desk/AskForm.js";
import { HeldBack } from "../PublishingNotes.js";
import { MaybeOutList } from "../MayBeOut.js";
import type { Draft, DraftView } from "./draft.js";
import type { Goal } from "./goal.js";
import { Ledger } from "./Ledger.js";
import { Notes } from "./Notes.js";
import { useRemembered } from "./remember.js";
import { maySubmit, obstaclesOf, stepOf } from "./step.js";
import { Judge, NotPart, Submit } from "./Verdict.js";
import type { Reading } from "./use-reading.js";
import { useSteps } from "./use-steps.js";
import { WhatIsNew } from "./WhatIsNew.js";

export interface ReviewPartProps {
  draft: Draft;
  view: DraftView;
  /** As it is on the screen, for what still stands in the way. */
  typed: PostDoc;
  problems: readonly Problem[];
  /** What is new, and what of it this person has had on the screen. */
  reading: Reading;
  whose: string | null;
  onWhose: (person: string | null) => void;
  /** Goes to where something can be changed. */
  onGo: (goal: Goal) => void;
  /** Opens the choice of a slot. */
  onPlan: () => void;
  /** Where it is, once it is on its way. */
  children?: ReactNode;
}

export const ReviewPart = memo(function ReviewPart(props: ReviewPartProps) {
  const { draft, view, typed, reading, whose, onWhose, children } = props;
  const { post } = view;
  const { status, reviews } = post.state;
  const isOut = status === "PUBLISHING" || status === "PUBLISHED";
  // Once the post is on its way, all buttons for it go at once.
  const headline = useRef<HTMLHeadingElement>(null);
  const part = useFocusKeeper<HTMLDivElement>(headline);
  return (
    <div ref={part} className="mh-sign">
      <HeldBack post={post} />
      {children}
      {/* In a review, it is among what has to be read. */}
      {!isOut && status !== "IN_REVIEW" && <MaybeOutList post={post} />}
      {!isOut && isMarked(post.state) && (
        <WhatIsNew reading={reading} post={typed} />
      )}
      <div>
        <h2 ref={headline} tabIndex={-1} className="font-semibold outline-none">
          Approvals
        </h2>
        {reviews.length === 0 && status !== "IN_REVIEW" && !isOut ? (
          <p className="mt-2 text-mh-sm text-mh-ink-soft">
            No review yet. After the first one, new words are blue and approved
            words black.
          </p>
        ) : (
          <>
            <p className="text-mh-sm text-mh-ink-soft">
              Who approved whose words
            </p>
            <Ledger state={post.state} whose={whose} onWhose={onWhose} />
          </>
        )}
      </div>
      {!isOut && <Next key={draft.postId} {...props} />}
      <Notes post={post} />
    </div>
  );
});

function Next(props: ReviewPartProps) {
  const { draft, view, problems, onPlan } = props;
  const { post } = view;
  const { state } = post;
  const room = useRoom();
  const steps = useSteps(draft);
  const sure = useSure();
  const box = useRef<HTMLDivElement>(null);
  const part = useFocusKeeper<HTMLDivElement>(box);
  /** Somebody writes what should change. */
  const [isAsking, setAsking] = useState(false);
  const change = useRemembered(post.id, "change");
  const mayBack = maySubmit(post, room);
  const { name } = room.publication;

  async function takeBack() {
    const question = {
      title: "Take it back to draft?",
      says: ["It doesn’t go out then, and needs another review before it can."],
      yes: "Take it back",
    };
    if (state.status !== "APPROVED" || (await sure(question))) {
      await steps.withdraw();
    }
  }
  const back = (state.status === "IN_REVIEW" || state.status === "APPROVED") &&
    mayBack && (
      <Button decides look="quiet" onClick={() => void takeBack()}>
        Take it back to draft
      </Button>
    );
  const mayPlan = can(room.me.role, "schedule", false);
  const at = slotOf(state);
  const obstacles = obstaclesOf(problems, room);

  const step = stepOf(state, room);
  const next = (() => {
    switch (step) {
      case "submit":
        return <Submit {...props} steps={steps} />;
      case "judge":
      case "wait":
        return (
          <>
            <Judge
              {...props}
              steps={steps}
              onAsk={() => setAsking(true)}
              started={[change[0], change[1]]}
            />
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
                decides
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
                {obstacles[0].text} After it goes out, you can’t change the
                title or descriptions.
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
              <Button
                decides
                busy={steps.isBusy}
                onClick={() => void steps.restore()}
              >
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
    <div ref={part} className="mh-sign-next">
      <div
        ref={box}
        data-verdict
        tabIndex={-1}
        role="group"
        aria-label="What is next"
        className="mh-do"
      >
        <NotPart view={view} />
        {/* It stays whatever becomes of the post, and the words with it. */}
        {isAsking ? (
          <Asking
            post={post}
            text={change}
            send={(words) => steps.askForChanges(words)}
            onEnd={() => {
              flushSync(() => setAsking(false));
              box.current?.focus();
            }}
          />
        ) : (
          next
        )}
      </div>
    </div>
  );
}

/** Writing what should change, also while others go on with the post. */
function Asking({
  post,
  text,
  send,
  onEnd,
}: {
  post: PostDoc;
  text: Parameters<typeof AskForm>[0]["text"];
  send: (words: string) => Answering;
  onEnd: () => void;
}) {
  const room = useRoom();
  const isGone = !mayAsk(post.state, room);
  return (
    <>
      {isGone && (
        <p role="alert" className="border-l-4 border-mh-red pl-3 text-mh-sm">
          {happenedTo(post.state, room)}
        </p>
      )}
      <AskForm
        read={post}
        isGone={isGone}
        text={text}
        send={send}
        onCancel={onEnd}
        onEnd={onEnd}
      />
    </>
  );
}
