/**
 * How many big things happen at once. An image or a part of a file takes tens
 * of megabytes while it is made or sent, so there is a limit for each person,
 * one for the whole process, and for files one for each request.
 */
import { tooManyAtOnce } from "./problems.js";

const LIMITS = {
  images: { person: 3, all: 8 },
  files: { person: 3, all: 12 },
} as const;

/** A response holds all the parts that one request asked for. */
const PARTS_PER_REQUEST = 3;

export function createSlots() {
  const taken = new Map<string, number>();
  const count = (key: string) => taken.get(key) ?? 0;
  const add = (key: string, by: number) => {
    const next = count(key) + by;
    if (next === 0) taken.delete(key);
    else taken.set(key, next);
  };
  const parts = new WeakMap<object, number>();

  return {
    /** Runs the task, or refuses at once if too many of its kind run. */
    async run<T>(
      kind: keyof typeof LIMITS,
      actorId: string,
      task: () => Promise<T>,
    ): Promise<T> {
      const { person, all } = LIMITS[kind];
      const own = `${kind}:${actorId}`;
      if (count(own) >= person || count(kind) >= all) throw tooManyAtOnce();
      add(own, 1);
      add(kind, 1);
      try {
        return await task();
      } finally {
        add(own, -1);
        add(kind, -1);
      }
    },

    /** Counts a part of a file toward what this request may hold. */
    part(request: object): void {
      const asked = (parts.get(request) ?? 0) + 1;
      parts.set(request, asked);
      if (asked > PARTS_PER_REQUEST) throw tooManyAtOnce();
    },
  };
}
