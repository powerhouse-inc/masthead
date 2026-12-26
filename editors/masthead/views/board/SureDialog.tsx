/** Asks before something is lost that Undo can't bring back. */
import { useState } from "react";
import { sureOf } from "../../lib/board-after.js";
import { COLUMN_NAMES, columnOf, type Column } from "../../lib/board.js";
import type { PostDoc } from "../../lib/newsroom.js";
import { titleOf } from "../../lib/standing.js";
import { useMinute, useRoom } from "../../lib/use-newsroom.js";
import { Button, Dialog } from "../../ui/index.js";
import type { BoardMoves } from "./use-board-moves.js";

export function SureDialog({
  post,
  to,
  moves: { rules, carryOut },
  onClose,
}: {
  post: PostDoc;
  to: Column;
  moves: BoardMoves;
  onClose: () => void;
}) {
  const room = useRoom();
  const now = useMinute();
  const [isBusy, setBusy] = useState(false);
  // Both as they are at this moment: somebody else may act while one thinks.
  const move = rules.moveTo(post.id, to);
  const question = move && sureOf(post, move, room, now);
  const [asked] = useState(question);

  async function yes() {
    if (!move) return;
    setBusy(true);
    await carryOut(post, move);
    onClose();
  }
  // While it is carried out, the post has moved before the answer is here.
  if (!isBusy && (!question || question.title !== asked?.title)) {
    const target = rules.target(post.id, to);
    return (
      <Dialog title="Somebody was faster" onClose={onClose}>
        <p>
          “{titleOf(post)}” has changed meanwhile, so nothing was done.{" "}
          {target?.why ?? target?.says}
        </p>
        <div className="mt-5">
          <Button look="solid" onClick={onClose}>
            Close
          </Button>
        </div>
      </Dialog>
    );
  }
  const { title, says, yes: label } = question ?? asked!;
  return (
    <Dialog title={title} onClose={onClose}>
      <p>{says}</p>
      <div className="mt-5 flex flex-wrap gap-2">
        <Button look="solid" busy={isBusy} onClick={() => void yes()}>
          {label}
        </Button>
        <Button onClick={onClose}>
          Leave it in {COLUMN_NAMES[columnOf(post.state)]}
        </Button>
      </div>
    </Dialog>
  );
}
