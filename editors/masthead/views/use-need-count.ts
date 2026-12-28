/** How many things need this person, wherever that is told. */
import { useMemo } from "react";
import { needsOf } from "../lib/needs.js";
import { useMinute, useReady, useRoom } from "../lib/use-newsroom.js";
import { useUnsaved } from "./composer/drafts.js";

export function useNeedCount(): number {
  const { posts } = useReady();
  const room = useRoom();
  const now = useMinute();
  const held = useUnsaved().filter(({ held }) => held !== null).length;
  const needs = useMemo(
    () => needsOf(posts, room, now).length,
    [posts, room, now],
  );
  return needs + held;
}
