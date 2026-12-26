/**
 * The next step once more, beside the status: where the columns are narrow, the
 * review can be out of sight.
 */
import { useState } from "react";
import type { Problem } from "../../../../lib/compose.js";
import type { PostDoc } from "../../lib/newsroom.js";
import { useRoom } from "../../lib/use-newsroom.js";
import { Button } from "../../ui/index.js";
import type { Draft, DraftView } from "./draft.js";
import { Judge } from "./ReviewPart.js";
import { maySubmit, obstaclesOf, stepOf } from "./step.js";
import { Sure, type Question } from "./Sure.js";
import { useSteps } from "./use-steps.js";

const nothing = () => undefined;

export function NextStep({
  draft,
  view,
  typed,
  problems,
}: {
  draft: Draft;
  view: DraftView;
  typed: PostDoc;
  problems: readonly Problem[];
}) {
  const room = useRoom();
  const steps = useSteps(draft);
  const [question, setQuestion] = useState<Question | null>(null);
  const step = stepOf(view.post.state, room);
  const isReady =
    maySubmit(view.post, room) &&
    obstaclesOf(typed.state, problems, room).length === 0;
  return (
    <span className="mh-only-narrow">
      {step === "judge" && view.news.length === 0 && (
        <Judge
          draft={draft}
          view={view}
          typed={typed}
          problems={problems}
          steps={steps}
          onAsk={setQuestion}
          isShort
          whose={null}
          onWhose={nothing}
          onGo={nothing}
          onPlan={nothing}
        />
      )}
      {step === "submit" && isReady && (
        <Button
          look="solid"
          busy={steps.isBusy}
          onClick={() => void steps.submit()}
        >
          Ask for review
        </Button>
      )}
      {question && (
        <Sure question={question} onClose={() => setQuestion(null)} />
      )}
    </span>
  );
}
