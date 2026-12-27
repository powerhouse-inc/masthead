/**
 * The texts of one post as one person has them: on the screen, on the server,
 * and what each was made from. Everything here happens at once and knows
 * nothing of saving. `saver.ts` sends what is unsaved.
 *
 * No text is ever set to another one. A key, an Undo and what others write are
 * all changes from one text to another, made in whatever is there by then.
 */
import type { PostDoc, Refusal } from "../../lib/newsroom.js";
import { fingerprintOf } from "../../lib/of-state.js";
import { fieldsOf, isSaved, type Field, type Words } from "../../lib/words.js";
import type { DraftView, Kept, Leftover } from "./draft-types.js";
import {
  at,
  holds,
  isLocked,
  mergeField,
  stillNewIn,
  textsOf,
  type Texts,
} from "./fields.js";
import { settle, type Choice, type Clash, type Merged } from "./merge.js";
import { newsBetween, withNews, withoutSeen, type News } from "./news.js";

export type PostTexts = ReturnType<typeof createTexts>;

/** A text at one moment, and what it was made from. */
interface Moment {
  text: string;
  base: string;
}

/** Takes something back, in the texts that are open by then. */
export type Back = (texts: PostTexts) => void;

export function createTexts(first: PostDoc, me: () => string) {
  let post = first;
  /** What the server has, as far as this draft has heard. */
  const server = textsOf(post.state);
  /** What the words were made from. The same, but for clashes. */
  const base = { ...server };
  const words = { ...server };
  /** On their way, or without an answer. */
  const sent = new Map<Field, Moment>();
  const clashes = new Map<Field, Merged>();
  const refused = new Map<Field, { text: string; why: Refusal }>();
  /** Refused together with others, so each goes by itself. */
  const apart = new Set<Field>();
  let news: News[] = [];
  /** How often something came in that wasn't typed here. */
  let foreign = 0;
  let leftovers: Leftover[] = [];

  const momentOf = (field: Field): Moment => ({
    text: at(words, field),
    base: at(base, field),
  });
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
  /** Why nothing can be put into this text any more, or null. */
  const closed = (field: Field): "gone" | "locked" | null =>
    !(field in words)
      ? "gone"
      : isLocked(post.state) && field !== "brief"
        ? "locked"
        : null;

  /** Puts words beside the text, unless there are none. */
  function leave(field: Field, why: Leftover["why"], text: string) {
    if (text.trim() === "") return;
    leftovers = [
      ...leftovers.filter((one) => one.field !== field || one.text !== text),
      { field, text, why },
    ];
  }

  /** Compares one text with the server's, and takes over what fits. */
  function join(field: Field, theirs = at(server, field)) {
    const mine = at(words, field);
    const merged = mergeField(field, at(base, field), mine, theirs);
    words[field] = merged.text;
    base[field] = merged.base;
    server[field] = theirs;
    if (merged.clashes.length > 0) clashes.set(field, merged);
    else clashes.delete(field);
  }

  /**
   * Makes the change from one text to another in the one that is there by now.
   * Whoever made it may not have heard yet of what has come in.
   */
  function turn(field: Field, from: string, to: string) {
    const now = at(words, field);
    if (now === from) words[field] = to;
    else {
      const merged = mergeField(field, from, to, now);
      // Where it clashes, it is as if theirs hadn't come in yet, so that it
      // clashes with the server.
      const was = mergeField(field, now, merged.base, at(base, field));
      if (merged.clashes.length > 0 && was.clashes.length > 0) {
        // One's own unsaved words are too close to tell. They stay.
        const { text, clashes: open } = mergeField(field, from, now, to);
        words[field] = text;
        for (const { theirs } of open) leave(field, "close", theirs);
      } else {
        words[field] = merged.text;
        if (merged.clashes.length > 0) base[field] = was.text;
        for (const { theirs } of merged.clashes) {
          // One's own words since then, which the server doesn't have.
          if (!holds(at(server, field), theirs)) {
            leave(field, "close", theirs);
          }
        }
      }
    }
    if (now !== from || clashes.has(field)) join(field);
  }

  /** What an Undo has brought back and the text can't take comes beside it. */
  function putBeside(field: Field, pieces: readonly string[]) {
    const { clashes: open = [] } = clashes.get(field) ?? {};
    const shown = [at(words, field), ...open.map(({ theirs }) => theirs)];
    for (const piece of pieces) {
      if (!shown.some((text) => holds(text, piece))) {
        leave(field, "undone", piece);
      }
    }
  }

  /**
   * Takes back what made `made` of `was`: the old text with what it was made
   * from, then all that others have written since, then what one has typed
   * since oneself. `pieces` are to be in sight again.
   */
  function goBack(
    field: Field,
    was: Moment,
    made: Moment,
    pieces: readonly string[] = [],
  ) {
    const why = closed(field);
    if (why) {
      for (const text of [was.text, ...pieces]) {
        if (!holds(at(server, field), text)) leave(field, why, text);
      }
      return;
    }
    const now = momentOf(field);
    // How it would be if one had typed nothing since.
    const idle = mergeField(field, made.base, made.text, now.base).text;
    [words[field], base[field]] = [was.text, was.base];
    join(field);
    turn(field, idle, now.text);
    putBeside(field, pieces);
  }

  /** Whether the words are still made from what was sent. */
  const isSentFrom = (field: Field) =>
    sent.get(field)?.base === at(base, field);

  function arrived(field: Field, text: string) {
    if (isSentFrom(field)) base[field] = server[field] = text;
    else if (field in words) {
      // An Undo has gone back behind it, so it is like any other text there.
      // If it was a choice, the other version isn't on the server any more.
      const { clashes: open = [] } = clashes.get(field) ?? {};
      join(field, text);
      putBeside(
        field,
        open.map(({ theirs }) => theirs),
      );
    }
    sent.delete(field);
  }

  /**
   * Whether what was sent is in the text of the server, although nobody said so:
   * it is, if putting it in changes nothing there. Others may have gone on with
   * it since.
   */
  function hasArrived(field: Field, { text, base: from }: Moment, now: string) {
    if (now === text) return true;
    if (isSaved(field, text, from) || now === from) return false;
    const both = mergeField(field, from, text, now);
    return both.clashes.length === 0 && both.text === now;
  }

  /** Puts aside what has no place in the newer post any more. */
  function putAside(theirs: Texts, locked: boolean) {
    const mine = new Set(unsaved());
    for (const field of fieldsOf(words)) {
      const isGone = !(field in theirs);
      if (!isGone && !(locked && field !== "brief")) continue;
      const text = at(words, field);
      if (mine.has(field) && !isSaved(field, text, at(theirs, field))) {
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
    goBack,

    parts: (): Pick<
      DraftView,
      "words" | "clashes" | "refused" | "news" | "leftovers"
    > => ({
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
        sent: Object.fromEntries(
          [...sent.keys()]
            .filter(isSentFrom)
            .map((field) => [field, sent.get(field)?.text]),
        ),
        leftovers,
      };
    },

    /**
     * Takes over the post as it is now. `own`: what oneself has just changed in
     * it, a text or a place. False if that post is older than the one that is
     * here.
     */
    absorb(next: PostDoc, own: "nothing" | "text" | "all" = "nothing") {
      if (next.revision < post.revision) return false;
      const theirs = textsOf(next.state);
      for (const [field, one] of [...sent]) {
        if (hasArrived(field, one, at(theirs, field))) arrived(field, one.text);
      }
      if (next !== post) {
        const isOwn = own !== "nothing";
        const by = own === "text" ? null : me();
        const more = newsBetween(post, next, server, theirs, by);
        // No revision tells of a place that went at the same time.
        if (own === "text" && more.some(({ what }) => what !== "words")) {
          foreign++;
        }
        // A place that an Undo brings back has a text that wasn't on the
        // screen, though it is no news to whoever pressed it.
        if (
          own !== "text" &&
          fingerprintOf(next.state) !== fingerprintOf(post.state)
        ) {
          foreign++;
        }
        if (!isOwn) {
          news = withNews(news, more);
        } else {
          // Nor of a brief, so it may still be somebody else's.
          const isTheirs = (one: News) =>
            one.what !== "words" || one.field === "brief";
          news = withNews(news, more.filter(isTheirs));
        }
      }
      putAside(theirs, isLocked(next.state));
      for (const field of fieldsOf(theirs)) {
        if (!(field in words)) {
          words[field] = base[field] = server[field] = theirs[field];
        } else join(field, theirs[field]);
      }
      post = next;
      return true;
    },

    /**
     * Takes a text as it was typed. `before` is what the field had before the
     * key, which may be older than what is here. False if nothing is different.
     */
    write(field: Field, text: string, before = at(words, field)): boolean {
      if (text === before) return false;
      const why = closed(field);
      if (why) {
        // The field hasn't heard yet. Its text gets longer with each key.
        leftovers = leftovers.filter(
          (one) => one.field !== field || one.text !== before,
        );
        leave(field, why, text);
      } else turn(field, before, text);
      return true;
    },

    sending: (fields: readonly Field[]) => {
      for (const field of fields) sent.set(field, momentOf(field));
    },
    /** `stored` is what the server made of it, if it isn't the same. */
    arrived(field: Field, text: string, stored = text) {
      const isChanged = !isSaved(field, text, stored);
      if (isChanged && at(words, field) === text) words[field] = stored;
      arrived(field, isChanged ? stored : text);
      refused.delete(field);
      apart.delete(field);
    },
    notSent: (fields: readonly Field[]) => {
      for (const field of fields) sent.delete(field);
    },
    refuse: (field: Field, text: string, why: Refusal) => {
      refused.set(field, { text, why });
    },
    /** One of these was refused. Which it was shows once each goes alone. */
    part: (fields: readonly Field[]) => {
      for (const field of fields) apart.add(field);
    },
    isApart: (field: Field) => apart.has(field),
    /** What was refused may be right by now, such as an address that is free. */
    tryAgain: () => refused.clear(),

    /** One has read these, and nothing that came after them. */
    read: (seen: readonly News[] = news) => {
      news = withoutSeen(news, seen, post);
    },
    /** One's own file is no news. */
    forgetFile: (mediaId: string) => {
      news = news.filter(
        (one) => one.what !== "file" || one.mediaId !== mediaId,
      );
    },

    /**
     * Decides a clash, if it is still the one that somebody has `seen`. Ends in
     * the way back, or in null.
     */
    settle(
      field: Field,
      seen: Pick<Clash, "mine" | "theirs">,
      choice: Choice,
    ): Back | null {
      const merged = clashes.get(field);
      const index =
        merged?.clashes.findIndex(
          ({ mine, theirs }) => mine === seen.mine && theirs === seen.theirs,
        ) ?? -1;
      if (!merged || index < 0) return null;
      const was = momentOf(field);
      const next = settle(merged, index, choice);
      [words[field], base[field]] = [next.text, next.base];
      const made = momentOf(field);
      join(field);
      return (texts) =>
        texts.goBack(field, was, made, [seen.mine, seen.theirs]);
    },

    /** Takes one's unsaved words out. Ends in the way back. */
    revert(): Back {
      const all = unsaved().map((field) => {
        const was = momentOf(field);
        words[field] = base[field] = at(server, field);
        clashes.delete(field);
        return { field, was, made: momentOf(field) };
      });
      return (texts) => {
        for (const { field, was, made } of all) texts.goBack(field, was, made);
      };
    },

    /** Turns one text into another as it was seen. Ends in the way back. */
    replace(field: Field, text: string, seen: string): Back {
      this.write(field, text, seen);
      return (texts) => void texts.write(field, seen, text);
    },

    /** The texts in it that the post doesn't have. */
    stillNew: (kept: Kept): Field[] => stillNewIn(kept, server),

    /** Puts words of an earlier session back in, or beside the text. */
    takeIn(kept: Kept) {
      const own = new Set(unsaved());
      for (const field of fieldsOf(kept.mine)) {
        const text = kept.mine[field] ?? "";
        const from = kept.base[field] ?? "";
        const theirs = at(server, field);
        const why = closed(field);
        if (why) {
          if (!isSaved(field, text, theirs)) leave(field, why, text);
        } else if (own.has(field)) {
          // Something was typed since, and isn't saved either.
          const both = mergeField(field, from, text, at(words, field));
          if (both.clashes.length > 0) leave(field, "older", text);
          else words[field] = both.text;
          join(field);
        } else {
          words[field] = text;
          base[field] = kept.sent[field] === theirs ? theirs : from;
          join(field);
        }
      }
      for (const { field, text, why } of kept.leftovers) {
        leave(field, why, text);
      }
    },

    /** Throws leftover words away. Ends in the way back. */
    drop(field: Field, text?: string): Back {
      const isIt = (one: Leftover) =>
        one.field === field && (text === undefined || one.text === text);
      const thrown = leftovers.filter(isIt);
      leftovers = leftovers.filter((one) => !isIt(one));
      return (texts) => texts.leaveAgain(thrown);
    },
    leaveAgain: (some: readonly Leftover[]) => {
      for (const { field, text, why } of some) leave(field, why, text);
    },
  };
}
