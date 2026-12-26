/** The text of a post that somebody wants to approve or send back. */
import { useMemo } from "react";
import { askedFor } from "../../lib/happened.js";
import type { PostDoc } from "../../lib/newsroom.js";
import { titleOf } from "../../lib/standing.js";
import { useMinute, useRoom } from "../../lib/use-newsroom.js";
import { awaitsReviewBy } from "../../lib/waiting.js";
import { SidePanel } from "../../ui/index.js";
import { OpenRowContext } from "../desk/open-rows.js";
import { ReviewHere } from "../desk/ReviewHere.js";
import { Why } from "../desk/Row.js";

export function ReadPanel({
  post,
  asks,
  onClose,
}: {
  post: PostDoc;
  /** It was dropped on "Changes asked for". */
  asks: boolean;
  onClose: () => void;
}) {
  const room = useRoom();
  const now = useMinute();
  /** Somebody else has answered meanwhile. What was read stays in sight. */
  const isGone = !awaitsReviewBy(post.state, room.me.id, room.rules);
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
