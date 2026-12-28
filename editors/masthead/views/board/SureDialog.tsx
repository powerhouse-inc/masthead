/** Asks before something is lost that Undo can't bring back. */
import { useState } from "react";
import { isAsLeft, sureOf } from "../../lib/board-after.js";
import { COLUMN_NAMES, columnOf, type Column } from "../../lib/board.js";
import type { PostDoc } from "../../lib/newsroom.js";
import { titleOf } from "../../lib/standing.js";
import { useMinute, useRoom } from "../../lib/use-newsroom.js";
import { Button, Dialog } from "../../ui/index.js";
import type { BoardMoves } from "./use-board-moves.js";

const NOTHING = { title: "", says: "", yes: "" };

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
  /** The post that the question is about. Yes is no answer to anything newer. */
  const [asked] = useState(post);
  const [offer] = useState(() => rules.target(post.id, to));

  // Once it is done, the move is no longer possible, and the words stay.
  const [said, setSaid] = useState(question ?? NOTHING);
  if (question && !isBusy && question.says !== said.says) setSaid(question);

  async function yes() {
    if (!move) return;
    setBusy(true);
    await carryOut(post, move);
    onClose();
  }
  // While it is carried out, the post has moved before the answer is here.
  if (!isBusy && (!question || !isAsLeft(asked, post))) {
    const news = rules.news(post.id, to, offer);
    const why = rules.target(post.id, to)?.why;
    return (
      <Dialog title="Somebody was faster" onClose={onClose}>
        <p>
          “{titleOf(post)}”: {news} So it stays where it is. {why}
        </p>
        <div className="mt-5">
          <Button look="solid" onClick={onClose}>
            Close
          </Button>
        </div>
      </Dialog>
    );
  }
  const { title, says, yes: label } = said;
  return (
    <Dialog title={title} onClose={onClose}>
      <p>{says}</p>
      <div className="mt-5 flex flex-wrap gap-2">
        <Button decides look="solid" busy={isBusy} onClick={() => void yes()}>
          {label}
        </Button>
        <Button onClick={onClose}>
          Leave it in {COLUMN_NAMES[columnOf(asked.state)]}
        </Button>
      </div>
    </Dialog>
  );
}
