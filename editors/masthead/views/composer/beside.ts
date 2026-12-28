/** What a person types about a post beside its text: notes, and new texts for
 * places that have refused it. */
import type { Answer, Ready } from "../../lib/newsroom.js";
import { TRAY, type Keeper } from "./keeper.js";
import { createOutbox, joinLists, listIn, type Outbox } from "./outbox.js";
import { joinRewrites, rewritesOf } from "./refused.js";
import {
  createSmallText,
  joinLines,
  type JoinTexts,
  type SmallText,
} from "./small.js";

const JOINS = { "note-sent": joinLists, refused: joinRewrites };

/**
 * A note, and those on their way. What should change, in the post or at one
 * place of it. And new texts for places that have refused the post.
 */
export type SmallName =
  | "note"
  | "change"
  | `change ${string}`
  | keyof typeof JOINS;

const joinOf = (name: string): JoinTexts =>
  name in JOINS ? JOINS[name as keyof typeof JOINS] : joinLines;

/** The words in it, as people have typed them. */
const wordsIn = (name: string, text: string): string[] =>
  name === "note-sent"
    ? listIn(text)
    : name === "refused"
      ? rewritesOf(text).map(({ change }) => change.text)
      : [text];

const NOBODY_HERE: Answer = {
  ok: false,
  error: { code: "SIGNED_OUT", message: "Sign in again to send this." },
};

/** What somebody has typed beside a post, to be copied or thrown away. */
export interface BesideWords {
  key: string;
  postId: string;
  text: string;
  forget: () => void;
}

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
      texts.get(key) ?? createSmallText(keeper(), postId, name, joinOf(name));
    texts.set(key, known);
    return known;
  }

  return {
    small,
    /** The notes about a post that are typed, and those on their way. */
    outbox(postId: string): Outbox {
      const count = (text: string) =>
        ready()
          ?.posts.find(({ id }) => id === postId)
          ?.state.comments.filter(
            (one) => one.author.id === personId && one.text === text,
          ).length ?? 0;
      const known =
        outboxes.get(postId) ??
        createOutbox({
          typed: small(postId, "note"),
          sent: small(postId, "note-sent"),
          comment: (text) =>
            ready()?.actions.comment(postId, text) ??
            Promise.resolve(NOBODY_HERE),
          count,
        });
      outboxes.set(postId, known);
      return known;
    },
    /** Whether something is only on this page. */
    isLoose: () => [...texts.values()].some((one) => !one.isKept()),
    /** Whether a note is on its way. */
    isSending: () =>
      [...outboxes.values()].some((one) => one.view().length > 0),
    /** Words that somebody has typed on this page and not sent, by post. */
    unsent: (): ReadonlyMap<string, { isKept: boolean }> => {
      const found = new Map<string, { isKept: boolean }>();
      for (const [key, text] of texts) {
        if (text.get().trim() === "") continue;
        const postId = key.slice(0, key.indexOf("/"));
        const before = found.get(postId)?.isKept ?? true;
        found.set(postId, { isKept: before && text.isKept() });
      }
      return found;
    },
    /** All of them, those of pages that are gone included. */
    async all(): Promise<BesideWords[]> {
      const own = [...texts].map(([key, text]) => {
        const [postId, name] = key.split(/\/(.*)/s);
        return {
          key,
          postId,
          name,
          text: text.get(),
          forget: () => text.set(""),
        };
      });
      return [...own, ...(await keeper().smalls())].flatMap(
        ({ name, text, ...one }) => {
          // Drafts of New post, which are offered there.
          if (one.postId === TRAY[0] && name === TRAY[1]) return [];
          const words = wordsIn(name, text).filter((some) => some.trim());
          return words.length > 0 ? { ...one, text: words.join("\n\n") } : [];
        },
      );
    },
  };
}
