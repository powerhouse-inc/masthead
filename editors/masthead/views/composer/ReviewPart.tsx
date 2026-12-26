/** The review beside the text: who approved what, and what can happen next. */
import { memo, useRef, useState, type ReactNode } from "react";
import type { Problem } from "../../../../lib/compose.js";
import { can } from "../../../../lib/roles.js";
import { isMarked } from "../../lib/ink.js";
import type { PostDoc } from "../../lib/newsroom.js";
import { routeOf } from "../../lib/route.js";
import { missedSlotOf, slotOf, turnOf } from "../../lib/standing.js";
import { useFocusKeeper } from "../../lib/use-focus-keeper.js";
import { useRoom } from "../../lib/use-newsroom.js";
import { Button } from "../../ui/index.js";
import type { Draft, DraftView } from "./draft.js";
import type { Goal } from "./goal.js";
import { Ledger } from "./Ledger.js";
import { Notes } from "./Notes.js";
import { ReadFirst } from "./ReadFirst.js";
import { maySubmit, obstaclesOf, stepOf } from "./step.js";
import { Sure, type Question } from "./Sure.js";
import { Judge, NotPart, Submit } from "./Verdict.js";
import { useToRead, type Reading } from "./use-reading.js";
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
  return (
    <div className="mh-sign">
      {children}
      {!isOut && isMarked(post.state) && (
        <WhatIsNew reading={reading} post={typed} />
      )}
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
  const { draft, view, typed, problems, reading, onPlan } = props;
  const { post } = view;
  const { state } = post;
  const room = useRoom();
  const steps = useSteps(draft);
  const [question, setQuestion] = useState<Question | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const part = useFocusKeeper<HTMLDivElement>(box);
  const toRead = useToRead(reading);
  /** Somebody writes what should change, and has read the rest meanwhile. */
  const [asking, setAsking] = useState<typeof toRead>(null);
  const first = toRead ?? asking;
  const isSettled = view.news.length === 0 && view.saving.is !== "clash";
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

  const step = stepOf(state, room);
  const next = (() => {
    switch (step) {
      case "submit":
        return <Submit {...props} steps={steps} />;
      case "judge":
      case "wait":
        return (
          <>
            {first && isSettled && step === "judge" ? (
              <ReadFirst
                view={view}
                reading={reading}
                toRead={first}
                steps={steps}
                onAsking={(is) => setAsking(is ? first : null)}
              />
            ) : (
              <Judge {...props} steps={steps} onAsk={setQuestion} />
            )}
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
    <div ref={part} className="mh-sign-next">
      <div ref={box} tabIndex={-1} className="mh-do outline-none">
        <NotPart view={view} />
        {next}
      </div>
      {question && (
        <Sure question={question} onClose={() => setQuestion(null)} />
      )}
    </div>
  );
}
