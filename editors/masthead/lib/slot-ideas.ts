/**
 * The ideas that have come for free slots, as long as the tab lasts. Whoever
 * leaves the screen and comes back, or lost the answer, doesn't pay again.
 */
import type { Answering } from "./actions.js";
import { mayRepeat, newRequest } from "./asking.js";
import type { AiIdeas, Idea } from "./newsroom.js";

export function createSlotIdeas() {
  const found = new Map<string, readonly Idea[]>();
  const requests = new Map<string, string>();
  const open = new Map<string, Answering<AiIdeas>>();
  return {
    kept: (key: string): readonly Idea[] | null => found.get(key) ?? null,
    keep(key: string, ideas: readonly Idea[] | null) {
      if (ideas === null) found.delete(key);
      else found.set(key, ideas);
    },
    find(
      key: string,
      ask: (request: string) => Answering<AiIdeas>,
    ): Answering<AiIdeas> {
      const waiting = open.get(key);
      if (waiting) return waiting;
      const request = requests.get(key) ?? newRequest();
      requests.set(key, request);
      const answering = ask(request)
        .then((answer) => {
          if (answer.ok) found.set(key, answer.value.ideas);
          if (answer.ok || !mayRepeat(answer.error.code)) requests.delete(key);
          return answer;
        })
        .finally(() => open.delete(key));
      open.set(key, answering);
      return answering;
    },
  };
}

export const slotIdeas = createSlotIdeas();
