/**
 * The next step once more, beside the status: where the columns are narrow, the
 * review can be out of sight. Further down it stays at the lower edge.
 */
import { useEffect, useId, useRef, useState, type RefObject } from "react";
import type { Problem } from "../../../../lib/compose.js";
import { useFocusKeeper } from "../../lib/use-focus-keeper.js";
import { useRoom } from "../../lib/use-newsroom.js";
import { useIsPhone } from "../../lib/use-width.js";
import { beforeReview } from "../../lib/verdicts.js";
import { newSays } from "../../lib/what-is-new.js";
import { Button } from "../../ui/index.js";
import type { Draft, DraftView } from "./draft.js";
import { Approve } from "./Verdict.js";
import { maySubmit, obstaclesOf, stepOf } from "./step.js";
import type { Reading } from "./use-reading.js";
import { useSteps } from "./use-steps.js";
import { Stepper } from "./WhatIsNew.js";

/** So many parts are named beside the button. The review lists all of them. */
const NAMED = 3;

interface NextStepProps {
  draft: Draft;
  view: DraftView;
  problems: readonly Problem[];
  reading: Reading;
}

export function NextStep(
  props: NextStepProps & {
    /** For `ReviewBar`, which takes over once this is out of sight. */
    spot: RefObject<HTMLSpanElement | null>;
  },
) {
  const { draft, view, problems, spot } = props;
  const room = useRoom();
  const steps = useSteps(draft);
  const step = stepOf(view.post.state, room);
  const isReady =
    maySubmit(view.post, room) && obstaclesOf(problems, room).length === 0;
  return (
    <span ref={spot} className="mh-only-narrow">
      {step === "judge" && view.news.length === 0 && <Verdict {...props} />}
      {step === "submit" && isReady && (
        <Button
          decides
          look="solid"
          busy={steps.isBusy}
          onClick={() => void steps.submit()}
        >
          {beforeReview(view.post.state, room).isUpToMe
            ? "Go on to approval"
            : "Ask for review"}
        </Button>
      )}
    </span>
  );
}

/** The button that approves, with what it covers, or what to read before. */
function Verdict({ draft, view, reading }: NextStepProps) {
  const steps = useSteps(draft);
  const covers = useRef<HTMLParagraphElement>(null);
  const part = useFocusKeeper<HTMLSpanElement>(covers);
  const id = useId();
  return (
    <span ref={part} className="mh-covers">
      <p ref={covers} id={id} data-verdict tabIndex={-1}>
        {newSays(reading.news, NAMED)}
      </p>
      <Approve view={view} reading={reading} steps={steps} describedBy={id} />
    </span>
  );
}

/** The app's bar with the strip on top, and on a phone the bar and the tabs. */
const UNDER_THE_BARS = "-124px 0px -72px 0px";
const ON_A_PHONE = "-60px 0px -72px 0px";

/** Nearly all of it: a button that is half gone is hard to press. */
const WHOLE = 0.9;

/** Whether something can be seen. It counts as seen until that is known. */
function useIsSeen(element: RefObject<HTMLElement | null>): boolean {
  const [isSeen, setSeen] = useState(true);
  const rootMargin = useIsPhone() ? ON_A_PHONE : UNDER_THE_BARS;
  useEffect(() => {
    if (!element.current) return;
    const observer = new IntersectionObserver(
      ([entry]) => setSeen(entry.intersectionRatio >= WHOLE),
      { rootMargin, threshold: WHOLE },
    );
    observer.observe(element.current);
    return () => observer.disconnect();
  }, [element, rootMargin]);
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
