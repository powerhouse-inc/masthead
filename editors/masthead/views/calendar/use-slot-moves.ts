/** Moves posts between the slots, and out of them. */
import { useMemo } from "react";
import type { MoveRules } from "../../lib/moving.js";
import { slotRules } from "../../lib/moving-slots.js";
import { useMinute, useReady, useRoom } from "../../lib/use-newsroom.js";
import { usePlan } from "../../lib/use-plan.js";

export function useSlotMoves(): MoveRules {
  const { posts, online } = useReady();
  const room = useRoom();
  const now = useMinute();
  const { moveTo, swap, takeOff } = usePlan();
  return useMemo(() => {
    const rules = slotRules(posts, room, now, online);
    async function drop(id: string, key: string): Promise<boolean> {
      const post = posts.find((one) => one.id === id);
      const move = rules.moveTo(id, key);
      if (!post || !move) return false;
      switch (move.kind) {
        case "stay":
          return true;
        case "leave":
          return (await takeOff(post)).ok;
        case "swap":
          return (await swap(post, move.other)).ok;
        case "take": {
          const { at, slotId } = move;
          return (await moveTo(post, { at: new Date(at), slotId })).ok;
        }
      }
    }
    return { ...rules, drop };
  }, [posts, room, now, online, moveTo, swap, takeOff]);
}
