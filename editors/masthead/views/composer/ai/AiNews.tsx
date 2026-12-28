/**
 * Says when the AI has answered: read out where somebody looks at the post, and
 * as a note with a way there on every other screen. It never takes the focus.
 */
import { useEffect, useRef, useState } from "react";
import { aiDoor } from "../../../lib/ai-door.js";
import { answerSays, TASK_OF, videoSays } from "../../../lib/ai-news.js";
import { hrefOf } from "../../../lib/place.js";
import { quoted } from "../../../lib/standing.js";
import { useReady } from "../../../lib/use-newsroom.js";
import { usePlace } from "../../../lib/use-place.js";
import { useToaster } from "../../../ui/index.js";
import { useDrafts } from "../drafts.js";

export function AiNews() {
  const drafts = useDrafts();
  const { posts } = useReady();
  const { view, id } = usePlace();
  const { say } = useToaster();
  const [said, setSaid] = useState("");
  const now = useRef({ posts, view, id });
  useEffect(() => {
    now.current = { posts, view, id };
  });
  useEffect(
    () =>
      drafts.hear((one) => {
        const { posts, view, id } = now.current;
        const { postId } = one;
        const isOpen = view === "post" && id === postId;
        const post = posts.find((some) => some.id === postId);
        const title = isOpen || !post ? null : quoted(post);
        const text =
          "video" in one
            ? videoSays(one.video, title)
            : answerSays(one.kind, one.isThere, title);
        // The same words twice are only read out if something changes.
        if (isOpen) setSaid((before) => (before === text ? `${text} ` : text));
        else {
          // Where the note leads, the answer is in sight.
          aiDoor.open(postId, "video" in one ? "video" : TASK_OF[one.kind]);
          const href = hrefOf("post", postId);
          say({ text, link: { label: "Open it", href } });
        }
      }),
    [drafts, say],
  );
  return (
    <p className="sr-only" role="status">
      {said}
    </p>
  );
}
