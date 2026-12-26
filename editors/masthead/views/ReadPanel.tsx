/** The text of a post, to approve it or to send it back. */
import { useMemo } from "react";
import { askedFor } from "../lib/happened.js";
import type { PostDoc } from "../lib/newsroom.js";
import { titleOf } from "../lib/standing.js";
import { useMinute, useRoom } from "../lib/use-newsroom.js";
import { mayAsk } from "../lib/verdicts.js";
import { SidePanel } from "../ui/index.js";
import { OpenRowContext } from "./desk/open-rows.js";
import { ReviewHere } from "./desk/ReviewHere.js";
import { Why } from "./desk/Row.js";

export function ReadPanel({
  post,
  asks,
  onClose,
}: {
  post: PostDoc;
  /** The question what should change is open from the start. */
  asks?: boolean;
  onClose: () => void;
}) {
  const room = useRoom();
  const now = useMinute();
  /** Somebody else has answered meanwhile. What was read stays in sight. */
  const isGone = !mayAsk(post.state, room);
  const why = askedFor(post.state, room, now);
  const row = useMemo(
    () => ({
      isGone,
      hold: (isOpen: boolean) => {
        if (!isOpen) onClose();
      },
    }),
    [isGone, onClose],
  );
  return (
    <SidePanel title={titleOf(post)} onClose={onClose}>
      <div className="mh-read">
        {why && <Why>{why}</Why>}
        <OpenRowContext value={row}>
          <ReviewHere post={post} inDialog asks={asks} />
        </OpenRowContext>
      </div>
    </SidePanel>
  );
}
