/** What is done once in a while: putting a post away. */
import { can } from "../../../../lib/roles.js";
import type { PostDoc } from "../../lib/newsroom.js";
import { isOnBlog, slotOf } from "../../lib/standing.js";
import { useMinute, useRoom } from "../../lib/use-newsroom.js";
import { Button, Menu, useSure, useWaits } from "../../ui/index.js";
import type { Draft } from "./draft.js";
import { useSteps } from "./use-steps.js";

export function More({ draft, post }: { draft: Draft; post: PostDoc }) {
  const room = useRoom();
  const now = useMinute();
  const steps = useSteps(draft);
  const sure = useSure();
  const waits = useWaits();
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
      ? isOnBlog(post.state)
        ? "It stays on the blog. To end that, take it off the blog first."
        : "It stays online, and is out of the way here."
      : "Nothing goes out. The text is kept as it is.";
  const archive = async () => {
    const slot =
      at === null || at <= now
        ? "It doesn’t go out then."
        : `It loses its slot ${room.times.whenAt(at, now)}, and somebody else can have it.`;
    const question = {
      title: "Archive it?",
      says: [`${slot} Restored, it is a draft and needs another review.`],
      yes: "Archive it",
    };
    if (steps.losesNothing || (await sure(question))) await steps.archive();
  };
  return (
    <Menu
      label="More"
      align="end"
      items={[
        {
          key: "archive",
          label: "Archive",
          hint: waits ?? hint,
          isOff: isGoing || waits !== null,
          onSelect: () => void archive(),
        },
      ]}
    >
      {(trigger) => (
        <Button {...trigger} look="quiet" busy={steps.isBusy}>
          More
        </Button>
      )}
    </Menu>
  );
}
