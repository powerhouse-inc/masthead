/**
 * Notes on their way, one after another. The field is empty at once for the
 * next thought, and what is refused comes back before it.
 */
import type { Answer, Answering } from "../../lib/newsroom.js";
import { joinLines, type SmallText } from "./small.js";

export interface OutboxOptions {
  typed: SmallText;
  /** Those on their way, kept until there is an answer. */
  sent: SmallText;
  comment: (text: string) => Answering;
  /** How often the post has this note of the same person. */
  count: (text: string) => number;
}

export type Outbox = ReturnType<typeof createOutbox>;

export const listIn = (kept: string): string[] => {
  try {
    return JSON.parse(kept || "[]") as string[];
  } catch {
    return [];
  }
};
export const joinLists = (older: string, now: string) =>
  JSON.stringify([...listIn(older), ...listIn(now)]);

export function createOutbox({ typed, sent, comment, count }: OutboxOptions) {
  const setList = (list: readonly string[]) =>
    sent.set(list.length > 0 ? JSON.stringify(list) : "");
  const back = (texts: readonly string[]) =>
    typed.set((now) => joinLines(texts.join("\n"), now));
  let queue: Promise<unknown> = Promise.resolve();
  let running = 0;
  let view = listIn(sent.get());

  /** A page that is gone doesn't know if its notes have arrived. */
  function look() {
    const left = listIn(sent.get());
    view = left;
    if (running > 0 || left.length === 0) return;
    back(left.filter((text) => count(text) === 0));
    setList([]);
  }
  look();
  sent.subscribe(look);

  return {
    /** The same list until something changes. */
    view: () => view,
    subscribe: sent.subscribe,
    /** Puts words back where they can be sent again. */
    back: (text: string) => back([text]),
    /** Sends what is typed. Null if that is nothing, or came back before. */
    send(): Promise<Answer | null> {
      const text = typed.get().trim();
      if (!text) return Promise.resolve(null);
      running++;
      const before = count(text);
      setList([...listIn(sent.get()), text]);
      typed.set("");
      const sending = queue.then(async () => {
        // One before it was refused, and took this one back along with it.
        if (!listIn(sent.get()).includes(text)) return null;
        const heard = await comment(text);
        // It is there, although nobody said so.
        const isThere = !heard.ok && count(text) > before;
        const answer: Answer = isThere ? { ok: true, value: undefined } : heard;
        const [, ...rest] = listIn(sent.get());
        setList(answer.ok ? rest : []);
        if (!answer.ok) back([text, ...rest]);
        return answer;
      });
      queue = sending.catch(() => undefined).finally(() => running--);
      return sending;
    },
  };
}
