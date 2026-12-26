/** What is done once in a while: putting a post away. */
import { useState } from "react";
import { can } from "../../../../lib/roles.js";
import type { PostDoc } from "../../lib/newsroom.js";
import { slotOf } from "../../lib/standing.js";
import { useMinute, useRoom } from "../../lib/use-newsroom.js";
import { Button, Menu } from "../../ui/index.js";
import type { Draft } from "./draft.js";
import { Sure, type Question } from "./Sure.js";
import { useSteps } from "./use-steps.js";

export function More({ draft, post }: { draft: Draft; post: PostDoc }) {
  const room = useRoom();
  const now = useMinute();
  const steps = useSteps(draft);
  const [question, setQuestion] = useState<Question | null>(null);
  const { status } = post.state;
  if (status === "ARCHIVED" || !can(room.me.role, "archive", false)) {
    return null;
  }
  const at = slotOf(post.state);
  const isOut = status === "PUBLISHED";
  const isGoing = status === "PUBLISHING";
  const hint = isGoing
    ? "Not while it is going out."
    : isOut
      ? "It stays online, and is out of the way here."
      : "Nothing goes out. The text is kept as it is.";
  const archive = () => {
    if (steps.losesNothing) return void steps.archive();
    setQuestion({
      title: "Archive it?",
      says: (
        <p>
          {at === null || at <= now
            ? "It doesn’t go out then."
            : `It loses its slot ${room.times.whenAt(at, now)}, and somebody else can have it.`}{" "}
          Restored, it is a draft and needs another review.
        </p>
      ),
      yes: "Archive it",
      act: () => void steps.archive(),
    });
  };
  return (
    <>
      <Menu
        label="More"
        align="end"
        items={[
          {
            key: "archive",
            label: "Archive",
            hint,
            isOff: isGoing,
            onSelect: archive,
          },
        ]}
      >
        {(trigger) => (
          <Button {...trigger} look="quiet" busy={steps.isBusy}>
            More
          </Button>
        )}
      </Menu>
      {question && (
        <Sure question={question} onClose={() => setQuestion(null)} />
      )}
    </>
  );
}
