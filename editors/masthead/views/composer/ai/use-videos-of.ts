/** A video of the open post may come from another device. Asks nobody outside. */
import { useEffect } from "react";
import { whyNoAi } from "../../../lib/ai-says.js";
import { useReady, useRoom } from "../../../lib/use-newsroom.js";
import { useDrafts } from "../drafts.js";

export function useVideosOf(postId: string) {
  const { videos } = useDrafts();
  const isOff = whyNoAi(useReady(), useRoom(), "video") !== null;
  useEffect(() => {
    if (!isOff) void videos.look(postId);
  }, [videos, postId, isOff]);
}
