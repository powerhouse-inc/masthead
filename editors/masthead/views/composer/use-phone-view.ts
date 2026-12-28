/** Which of its views a post shows on a phone, where only one has room. */
import { useEffect, useState } from "react";
import { aiDoor, useAiCalls, useAiDoor } from "../../lib/ai-door.js";

export type View = "text" | "preview" | "review" | "ai";

export function usePhoneView(postId: string) {
  const task = useAiDoor(postId);
  const calls = useAiCalls(postId);
  const [shown, setShown] = useState<View>("text");
  /** Zero until somebody has asked for the AI, here or before it was open. */
  const [answered, setAnswered] = useState(() => aiDoor.answered(postId));
  if (task === null) {
    if (shown === "ai") setShown("text");
  } else if (answered !== calls) {
    setAnswered(calls);
    setShown("ai");
  }
  useEffect(() => aiDoor.answer(postId), [postId, calls]);
  return [shown, setShown] as const;
}
