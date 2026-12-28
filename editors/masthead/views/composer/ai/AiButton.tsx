/** Opens the AI on a post, and says there how far it is. */
import { aiDoor } from "../../../lib/ai-door.js";
import { Button } from "../../../ui/index.js";
import { useQuestions, useVideos } from "../drafts.js";

export function AiButton({
  postId,
  isOpen,
  mayWrite,
}: {
  postId: string;
  isOpen: boolean;
  mayWrite: boolean;
}) {
  const [asked] = useQuestions(postId);
  const [videos] = useVideos();
  const states = Object.values(asked).map(({ state }) => state);
  const own = videos.filter((one) => one.postId === postId);
  const isAsking =
    states.includes("asking") || own.some(({ state }) => state === "RUNNING");
  const isThere =
    states.includes("there") || own.some(({ state }) => state === "READY");
  const label = isOpen
    ? "Close the AI"
    : isThere
      ? "See the AI’s answer"
      : isAsking
        ? "The AI is at work"
        : mayWrite
          ? "Ask the AI"
          : "Check with the AI";
  return (
    <Button
      aria-expanded={isOpen}
      onClick={() =>
        isOpen
          ? aiDoor.close(postId)
          : aiDoor.open(postId, firstFor(asked, mayWrite, own.length > 0))
      }
    >
      {label}
    </Button>
  );
}

/** Where an answer waits, or where most people begin. */
function firstFor(
  asked: ReturnType<typeof useQuestions>[0],
  mayWrite: boolean,
  hasVideo: boolean,
) {
  if (!mayWrite) return "check";
  if (hasVideo) return "video";
  const kinds = ["draft", "rewrite", "teasers", "check", "images"] as const;
  const waiting = kinds.find((kind) => asked[kind]);
  if (waiting === undefined) return asked.prompt ? "image" : "draft";
  return waiting === "images" ? "image" : waiting;
}
