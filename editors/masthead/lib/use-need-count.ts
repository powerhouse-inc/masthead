/** How many things need this person, wherever that is told. */
import { useMemo } from "react";
import { needsOf } from "./needs.js";
import { useMinute, useReady, useRoom } from "./use-newsroom.js";

export function useNeedCount(): number {
  const { posts } = useReady();
  const room = useRoom();
  const now = useMinute();
  return useMemo(() => needsOf(posts, room, now).length, [posts, room, now]);
}
