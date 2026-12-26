/**
 * The next step once more, beside the status: where the columns are narrow, the
 * review can be out of sight. Further down it stays at the lower edge.
 */
import { useEffect, useRef, useState, type RefObject } from "react";
import type { Problem } from "../../../../lib/compose.js";
import type { PostDoc } from "../../lib/newsroom.js";
import { useFocusKeeper } from "../../lib/use-focus-keeper.js";
import { useRoom } from "../../lib/use-newsroom.js";
import { newSays } from "../../lib/what-is-new.js";
import { Button } from "../../ui/index.js";
import type { Draft, DraftView } from "./draft.js";
import { ReadButton } from "./ReadFirst.js";
import { Judge } from "./Verdict.js";
import { maySubmit, obstaclesOf, stepOf } from "./step.js";
import { Sure, type Question } from "./Sure.js";
import { useToRead, type Reading } from "./use-reading.js";
import { useSteps } from "./use-steps.js";
import { Stepper } from "./WhatIsNew.js";

const nothing = () => undefined;

/** So many parts are named beside the button. The review lists all of them. */
const NAMED = 3;

interface NextStepProps {
  draft: Draft;
  view: DraftView;
  typed: PostDoc;
  problems: readonly Problem[];
  reading: Reading;
}

export function NextStep(
  props: NextStepProps & {
    /** For `ReviewBar`, which takes over once this is out of sight. */
    spot: RefObject<HTMLSpanElement | null>;
  },
) {
  const { draft, view, typed, problems, spot } = props;
  const room = useRoom();
  const steps = useSteps(draft);
  const step = stepOf(view.post.state, room);
  const isReady =
    maySubmit(view.post, room) &&
    obstaclesOf(typed.state, problems, room).length === 0;
  return (
    <span ref={spot} className="mh-only-narrow">
      {step === "judge" && view.news.length === 0 && <Verdict {...props} />}
      {step === "submit" && isReady && (
        <Button
          look="solid"
          busy={steps.isBusy}
          onClick={() => void steps.submit()}
        >
          Ask for review
        </Button>
      )}
    </span>
  );
}

/** The button that approves, with what it covers, or what to read before. */
function Verdict({ draft, view, typed, problems, reading }: NextStepProps) {
  const steps = useSteps(draft);
  const toRead = useToRead(reading);
  const [question, setQuestion] = useState<Question | null>(null);
  const covers = useRef<HTMLParagraphElement>(null);
  const part = useFocusKeeper<HTMLSpanElement>(covers);
  return (
    <span ref={part} className="mh-covers">
      <p ref={covers} tabIndex={-1} className="outline-none">
        {newSays(reading.news, NAMED)}
      </p>
      {toRead ? (
        <ReadButton reading={reading} toRead={toRead} />
      ) : (
        <Judge
          draft={draft}
          view={view}
          typed={typed}
          problems={problems}
          reading={reading}
          steps={steps}
          onAsk={setQuestion}
          isShort
          whose={null}
          onWhose={nothing}
          onGo={nothing}
          onPlan={nothing}
        />
      )}
      {question && (
        <Sure question={question} onClose={() => setQuestion(null)} />
      )}
    </span>
  );
}

/** The app's bar with the strip on top, and the tabs of a phone below. */
const UNDER_THE_BARS = "-124px 0px -72px 0px";

/** Nearly all of it: a button that is half gone is hard to press. */
const WHOLE = 0.9;

/** Whether something can be seen. It counts as seen until that is known. */
function useIsSeen(element: RefObject<HTMLElement | null>): boolean {
  const [isSeen, setSeen] = useState(true);
  useEffect(() => {
    if (!element.current) return;
    const observer = new IntersectionObserver(
      ([entry]) => setSeen(entry.intersectionRatio >= WHOLE),
      { rootMargin: UNDER_THE_BARS, threshold: WHOLE },
    );
    observer.observe(element.current);
    return () => observer.disconnect();
  }, [element]);
  return isSeen;
}

/** For a reviewer who has scrolled: the same at the lower edge of the page. */
export function ReviewBar({
  spot,
  isAway,
  ...props
}: NextStepProps & {
  spot: RefObject<HTMLSpanElement | null>;
  /** The review itself is open, where the button stands. */
  isAway: boolean;
}) {
  const { view, reading } = props;
  const isSeen = useIsSeen(spot);
  if (!reading.isReviewer || isSeen || isAway || view.news.length > 0) {
    return null;
  }
  return (
    <div className="mh-only-narrow mh-review-bar">
      {reading.stops.length > 1 && <Stepper step={reading.step} />}
      <Verdict {...props} />
    </div>
  );
}
