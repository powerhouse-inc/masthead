/**
 * In the place of "Approve", as long as something new hasn't been on the screen.
 * Asking for changes needs no reading to the end.
 */
import { useState } from "react";
import { turnOf } from "../../lib/standing.js";
import { useMinute, useRoom } from "../../lib/use-newsroom.js";
import { Button } from "../../ui/index.js";
import { AskForm } from "../desk/AskForm.js";
import { useRemembered } from "./remember.js";
import type { ReviewPartProps } from "./ReviewPart.js";
import { withoutApproval } from "./step.js";
import { readSays } from "../../lib/what-is-new.js";
import type { Reading } from "./use-reading.js";
import type { ToRead } from "./reading.js";
import type { Steps } from "./use-steps.js";

/** Leads to what this person hasn't seen yet. */
export const ReadButton = ({
  reading,
  toRead: { part, newWords },
}: {
  reading: Reading;
  toRead: ToRead;
}) => (
  <Button look="solid" onClick={() => reading.go(part)}>
    {readSays(part, newWords)}
  </Button>
);

export function ReadFirst({
  view,
  reading,
  toRead,
  steps,
  onAsking,
}: Pick<ReviewPartProps, "view" | "reading"> & {
  toRead: ToRead;
  steps: Steps;
  /** It stays while somebody writes what should change. */
  onAsking: (isAsking: boolean) => void;
}) {
  const room = useRoom();
  const now = useMinute();
  const { post } = view;
  const [isAsking, setAsking] = useState(false);
  // Under the same name as beside "Approve", so the words go along.
  const words = useRemembered(post.id, "change");
  const ask = (next: boolean) => {
    setAsking(next);
    onAsking(next);
  };
  return (
    <>
      <p>
        {turnOf(post.state, room)} {withoutApproval(post.state, room, now)}
      </p>
      {isAsking ? (
        <AskForm
          read={post}
          isGone={false}
          text={words}
          send={(comment) => steps.askForChanges(comment)}
          onCancel={() => ask(false)}
          onEnd={() => ask(false)}
        />
      ) : (
        <>
          <ReadButton reading={reading} toRead={toRead} />
          <Button onClick={() => ask(true)}>Ask for changes</Button>
        </>
      )}
    </>
  );
}
