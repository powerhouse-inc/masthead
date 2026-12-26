/** What a person types about a post beside its text: notes, and new texts for
 * places that have refused it. */
import type { Answer, Ready } from "../../lib/newsroom.js";
import type { Keeper } from "./keeper.js";
import { createOutbox, joinLists, type Outbox } from "./outbox.js";
import { joinRewrites } from "./refused.js";
import { createSmallText, joinLines, type SmallText } from "./small.js";

const JOINS = {
  note: joinLines,
  "note-sent": joinLists,
  change: joinLines,
  refused: joinRewrites,
};
export type SmallName = keyof typeof JOINS;

const NOBODY_HERE: Answer = {
  ok: false,
  error: { code: "SIGNED_OUT", message: "Sign in again to send this." },
};

export function createBeside(options: {
  keeper: () => Keeper;
  ready: () => Ready | null;
  personId: string;
}) {
  const { keeper, ready, personId } = options;
  const texts = new Map<string, SmallText>();
  const outboxes = new Map<string, Outbox>();

  function small(postId: string, name: SmallName): SmallText {
    const key = `${postId}/${name}`;
    const known =
      texts.get(key) ?? createSmallText(keeper(), postId, name, JOINS[name]);
    texts.set(key, known);
    return known;
  }

  return {
    small,
    /** The notes about a post that are typed, and those on their way. */
    outbox(postId: string): Outbox {
      const isThere = (text: string) =>
        ready()
          ?.posts.find(({ id }) => id === postId)
          ?.state.comments.some(
            (one) => one.author.id === personId && one.text === text,
          ) ?? false;
      const known =
        outboxes.get(postId) ??
        createOutbox({
          typed: small(postId, "note"),
          sent: small(postId, "note-sent"),
          comment: (text) =>
            ready()?.actions.comment(postId, text) ??
            Promise.resolve(NOBODY_HERE),
          has: isThere,
        });
      outboxes.set(postId, known);
      return known;
    },
    /** Whether something is only on this page. */
    isLoose: () => [...texts.values()].some((one) => !one.isKept()),
    /** The posts with words that somebody has typed and not sent. */
    unsent: (): string[] => [
      ...new Set(
        [...texts]
          .filter(([, text]) => text.get().trim() !== "")
          .map(([key]) => key.slice(0, key.lastIndexOf("/"))),
      ),
    ],
  };
}
