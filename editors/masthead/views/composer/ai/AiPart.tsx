/** The one place for the AI on a post, beside the text and never over it. */
import { useEffect, useRef } from "react";
import { aiDoor, TASKS, type Task } from "../../../lib/ai-door.js";
import { IconButton, TabPanel, Tabs } from "../../../ui/index.js";
import { CheckTask } from "./CheckTask.js";
import { DraftTask } from "./DraftTask.js";
import type { AiProps } from "./parts.js";
import { ImageTask } from "./ImageTask.js";
import { RewriteTask } from "./RewriteTask.js";
import { TeasersTask } from "./TeasersTask.js";
import { VideoTask } from "./VideoTask.js";

const VIEWS: Record<Task, (props: AiProps) => React.ReactNode> = {
  draft: DraftTask,
  rewrite: RewriteTask,
  teasers: TeasersTask,
  check: CheckTask,
  image: ImageTask,
  video: VideoTask,
};

export function AiPart({
  task,
  mayWrite,
  ...props
}: AiProps & {
  task: Task;
  /** Whoever only reads the post gets the remarks, and nothing else. */
  mayWrite: boolean;
}) {
  const { postId } = props.draft;
  const shown = mayWrite ? task : "check";
  const View = VIEWS[shown];
  const heading = useRef<HTMLHeadingElement>(null);
  // Somebody has opened it, from wherever that was.
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  return (
    <section className="mh-ai" aria-labelledby="mh-ai-title">
      <header className="flex items-center justify-between gap-3">
        <h2
          ref={heading}
          id="mh-ai-title"
          tabIndex={-1}
          className="mh-hl text-mh-h-md outline-none"
        >
          {mayWrite ? "Ask the AI" : "Check with the AI"}
        </h2>
        <IconButton
          icon="close"
          label="Close the AI"
          onClick={() => aiDoor.close(postId)}
        />
      </header>
      {mayWrite && (
        <Tabs
          label="What should the AI do?"
          name="mh-ai"
          tabs={TASKS}
          selected={shown}
          onSelect={(next) => aiDoor.open(postId, next)}
        />
      )}
      <TabPanel name="mh-ai" selected={shown}>
        <div className="mh-ai-task">
          <View {...props} />
        </div>
      </TabPanel>
      <p className="text-mh-sm text-mh-ink-soft">
        It only suggests: nothing is in the post until you apply it. What it
        costs counts toward this month’s budget.
      </p>
    </section>
  );
}
