/**
 * The texts of one post as one person has them: on the screen, on the server,
 * and what each was made from. Everything here happens at once and knows
 * nothing of saving. `draft.ts` sends what is unsaved.
 */
import { fingerprint } from "../../../../document-models/post/fingerprint.js";
import type { PostDoc, PostState, Refusal } from "../../lib/newsroom.js";
import {
  fieldsOf,
  isAlt,
  isPlace,
  isSaved,
  tagsIn,
  wordsOf,
  type Field,
  type Words,
} from "../../lib/words.js";
import type { DraftView, Kept, Leftover, Shift } from "./draft-types.js";
import {
  merge,
  settle,
  type Choice,
  type Joins,
  type Merged,
} from "./merge.js";
import { newsBetween, withNews, type News } from "./news.js";

const LINES = new Set<Field>(["title", "slug"]);
const joinsOf = (field: Field): Joins =>
  LINES.has(field) || isAlt(field) ? "line" : isPlace(field) ? "short" : "long";

const mergeTags = (base: string, mine: string, theirs: string): string => {
  const [was, my, their] = [base, mine, theirs].map(tagsIn);
  const kept = their.filter((tag) => my.includes(tag) || !was.includes(tag));
  const added = my.filter((tag) => !was.includes(tag) && !kept.includes(tag));
  return [...kept, ...added].join(", ");
};

function mergeField(
  field: Field,
  base: string,
  mine: string,
  theirs: string,
): Merged {
  if (field !== "tags") return merge(base, mine, theirs, joinsOf(field));
  const text = isSaved(field, base, theirs)
    ? mine
    : isSaved(field, base, mine)
      ? theirs
      : mergeTags(base, mine, theirs);
  const moved = (offset: number) => Math.min(offset, text.length);
  return { text, base: theirs, theirs, joins: "line", clashes: [], moved };
}

/** Once it goes out, and in the archive, a post stays as it is. */
export const isLocked = ({ status }: PostState): boolean =>
  status === "PUBLISHING" || status === "PUBLISHED" || status === "ARCHIVED";

type Texts = Record<string, string>;
const textsOf = (state: PostState) => wordsOf(state) as Texts;
const at = (all: Texts, field: Field) => (all as Partial<Texts>)[field] ?? "";

export type PostTexts = ReturnType<typeof createTexts>;

export function createTexts(first: PostDoc, me: () => string) {
  let post = first;
  /** What the server has, as far as this draft has heard. */
  const server = textsOf(post.state);
  /** What the words were made from. The same, but for clashes. */
  const base = { ...server };
  const words = { ...server };
  /** On their way, or without an answer. */
  const sent = new Map<Field, string>();
  const clashes = new Map<Field, Merged>();
  const refused = new Map<Field, { text: string; why: Refusal }>();
  let news: News[] = [];
  /** How often something came in that this draft didn't send. */
  let foreign = 0;
  let leftovers: Leftover[] = [];
  let shifts = new Map<Field, Shift>();

  const unsaved = (): Field[] =>
    fieldsOf(words).filter(
      (field) =>
        clashes.has(field) ||
        !isSaved(field, at(words, field), at(base, field)),
    );
  const refusalOf = (field: Field): Refusal | undefined => {
    const last = refused.get(field);
    return last?.text === at(words, field) ? last.why : undefined;
  };

  const shift = (field: Field, from: string, moved: Shift["moved"]) => {
    shifts = new Map(shifts).set(field, { from, moved });
  };

  /** Compares one text with the server's, and takes over what fits. */
  function join(field: Field, theirs: string) {
    const mine = at(words, field);
    const merged = mergeField(field, at(base, field), mine, theirs);
    if (merged.text !== mine) shift(field, mine, merged.moved);
    words[field] = merged.text;
    base[field] = merged.base;
    server[field] = theirs;
    if (merged.clashes.length > 0) clashes.set(field, merged);
    else clashes.delete(field);
  }

  const leave = (field: Field, why: Leftover["why"], text: string) => {
    leftovers = [
      ...leftovers.filter((one) => one.field !== field || one.text !== text),
      { field, text, why },
    ];
  };

  function arrived(field: Field, text: string) {
    base[field] = server[field] = text;
    sent.delete(field);
  }

  /** Puts aside what has no place in the newer post any more. */
  function putAside(theirs: Texts, locked: boolean) {
    const mine = new Set(unsaved());
    for (const field of fieldsOf(words)) {
      const isGone = !(field in theirs);
      if (!isGone && !(locked && field !== "brief")) continue;
      const text = at(words, field);
      const isThere = isSaved(field, text, at(theirs, field));
      if (mine.has(field) && !isThere && text.trim() !== "") {
        leave(field, isGone ? "gone" : "locked", text);
      }
      clashes.delete(field);
      refused.delete(field);
      sent.delete(field);
      if (isGone) {
        delete words[field];
        delete base[field];
        delete server[field];
      } else base[field] = words[field] = server[field] = theirs[field];
    }
  }

  return {
    post: () => post,
    word: (field: Field) => at(words, field),
    saved: (field: Field) => at(server, field),
    unsaved,
    isClash: (field: Field) => clashes.has(field),
    refusalOf,
    leftovers: () => leftovers,
    news: () => news,
    foreign: () => foreign,

    parts: (): Omit<DraftView, "post" | "saving"> => ({
      words: { ...words },
      clashes: new Map(clashes),
      refused: new Map(
        [...refused.keys()].flatMap((field) => {
          const why = refusalOf(field);
          return why ? [[field, why]] : [];
        }),
      ),
      news,
      leftovers,
      shifts,
    }),

    /** What the device has to keep, or null. */
    toKeep(now: number): Kept | null {
      const open = unsaved();
      if (open.length === 0 && leftovers.length === 0) return null;
      const only = (all: Texts): Words =>
        Object.fromEntries(open.map((field) => [field, at(all, field)]));
      return {
        at: now,
        title: at(words, "title") || post.state.title,
        mine: only(words),
        base: only(base),
        sent: Object.fromEntries(sent),
        leftovers,
      };
    },

    /** Takes over the post as it is now. `quietly`: all of it is one's own. */
    absorb(next: PostDoc, quietly = false) {
      if (next.revision < post.revision) return;
      const theirs = textsOf(next.state);
      for (const [field, text] of [...sent]) {
        // It may have arrived, although nobody said so.
        if (theirs[field] === text) arrived(field, text);
      }
      if (next !== post && !quietly) {
        if (fingerprint(next.state) !== fingerprint(post.state)) foreign++;
        news = withNews(news, newsBetween(post, next, server, theirs, me()));
      }
      putAside(theirs, isLocked(next.state));
      for (const field of fieldsOf(theirs)) {
        if (!(field in words)) {
          words[field] = base[field] = server[field] = theirs[field];
        } else join(field, theirs[field]);
      }
      post = next;
    },

    /** False if nothing is different. */
    write(field: Field, text: string): boolean {
      if (at(words, field) === text) return false;
      words[field] = text;
      if (clashes.has(field)) join(field, at(server, field));
      return true;
    },

    sending: (fields: readonly Field[]) => {
      for (const field of fields) sent.set(field, at(words, field));
    },
    arrived(field: Field, text: string) {
      arrived(field, text);
      refused.delete(field);
    },
    notSent: (fields: readonly Field[]) => {
      for (const field of fields) sent.delete(field);
    },
    refuse: (field: Field, text: string, why: Refusal) => {
      refused.set(field, { text, why });
    },

    read: () => {
      news = [];
    },
    /** One's own file is no news. */
    forgetFile: (mediaId: string) => {
      news = news.filter(
        (one) => one.what !== "file" || one.mediaId !== mediaId,
      );
    },

    /** Decides a clash. Ends in the way back. */
    settle(field: Field, clash: number, choice: Choice): () => void {
      const merged = clashes.get(field);
      const [text, from] = [at(words, field), at(base, field)];
      if (merged) {
        const next = settle(merged, clash, choice);
        if (next.text !== merged.text) shift(field, merged.text, next.moved);
        [words[field], base[field]] = [next.text, next.base];
        join(field, at(server, field));
      }
      return () => {
        [words[field], base[field]] = [text, from];
        join(field, at(server, field));
      };
    },

    /** Takes one's unsaved words out. Ends in what they were. */
    revert(): (readonly [Field, string])[] {
      const mine = unsaved().map((field) => [field, at(words, field)] as const);
      for (const [field] of mine) {
        words[field] = base[field] = at(server, field);
        clashes.delete(field);
      }
      return mine;
    },

    /** The texts in it that the post doesn't have. */
    stillNew: (kept: Kept): Field[] => [
      ...fieldsOf(kept.mine).filter((field) => {
        const theirs = at(server, field);
        const [mine, last] = [kept.mine[field], kept.sent[field]];
        const hasArrived =
          last !== undefined &&
          isSaved(field, last, theirs) &&
          isSaved(field, mine, last);
        return !isSaved(field, mine, theirs) && !hasArrived;
      }),
      ...kept.leftovers.map(({ field }) => field),
    ],

    /** Puts words of an earlier session back in, or beside the text. */
    takeIn(kept: Kept) {
      const own = new Set(unsaved());
      const locked = isLocked(post.state);
      for (const field of fieldsOf(kept.mine)) {
        const text = kept.mine[field] ?? "";
        const from = kept.base[field] ?? "";
        const theirs = at(server, field);
        if (!(field in words)) leave(field, "gone", text);
        else if (locked && field !== "brief") leave(field, "locked", text);
        else if (own.has(field)) {
          // Something was typed since, and isn't saved either.
          const both = mergeField(field, from, text, at(words, field));
          if (both.clashes.length > 0) leave(field, "older", text);
          else words[field] = both.text;
        } else {
          words[field] = text;
          base[field] = kept.sent[field] === theirs ? theirs : from;
          join(field, theirs);
        }
      }
      for (const { field, text, why } of kept.leftovers) {
        leave(field, why, text);
      }
    },

    /** Throws leftover words away. Ends in the way back. */
    drop(field: Field, text?: string): () => void {
      const before = leftovers;
      leftovers = leftovers.filter(
        (one) =>
          one.field !== field || (text !== undefined && one.text !== text),
      );
      return () => {
        for (const one of before) {
          if (!leftovers.includes(one)) leave(one.field, one.why, one.text);
        }
      };
    },
  };
}
