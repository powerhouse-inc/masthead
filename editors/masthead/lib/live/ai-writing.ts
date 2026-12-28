/** What people ask the AI to write. Each question is paid once. */
import { unlessGivenUp } from "../asking.js";
import type { AiQuestions, Asking, IdeasWish, Kept } from "../newsroom.js";
import { timesIn } from "../time.js";
import { Refused } from "./errors.js";
import * as queries from "./queries.js";
import { refusalFrom } from "./refusing.js";
import type { Work } from "./work.js";

/** So many titles, and so much of each, the API takes. */
const MOST_TITLES = 100;
const MOST_OF_ONE = 300;
const IDEAS = 3;
/** The model may be asked twice, for up to 90 seconds each. */
const WRITING = 200_000;
/** The lists of the models may have to be loaded first. */
export const LISTS = 60_000;
/** So many questions are remembered, for when they are asked again. */
const REMEMBERED = 50;

/** One question to the AI: `limit` is for how long it may take. */
export const createPaying =
  ({ call, run }: Work) =>
  <T>(
    { request, signal }: Asking,
    query: string,
    limit: number,
    variables: (until: number) => object | Promise<object>,
  ) =>
    unlessGivenUp(
      signal,
      run(
        async (until) => {
          const input = { request, ...(await variables(until)) };
          return call<T>(until, query, input, { limit, signal });
        },
        { isPaid: true },
      ),
    );

/** What only the first try works out, since the next one has to be the same. */
function createMemory<T>() {
  const known = new Map<string, Promise<T>>();
  return (request: string, make: () => Promise<T>): Promise<T> => {
    const before = known.get(request);
    if (before) return before;
    const made = make();
    known.set(request, made);
    made.catch(() => known.delete(request));
    if (known.size > REMEMBERED) known.delete([...known.keys()][0]);
    return made;
  };
}

interface Answered {
  state: "RUNNING" | "DONE" | "FAILED" | "UNKNOWN";
  code: string | null;
  error: string | null;
}

type TextQuestions = Pick<
  AiQuestions,
  | "findIdeas"
  | "writeDraft"
  | "rewrite"
  | "writeTeasers"
  | "checkText"
  | "writeImagePrompt"
  | "keptAnswer"
>;

export function textQuestions(work: Work): TextQuestions {
  const { call, clock, copy, run } = work;
  const pay = createPaying(work);
  const wishes = createMemory<object>();
  const prices = createMemory<number>();

  /** Which slot the ideas are for, in words, and what they should be about. */
  function themeOf({ slot, theme = "" }: IdeasWish): string {
    const { slots, timezone } = copy().publication.state;
    const says = [theme.trim()];
    if (slot) {
      const { at, slotId } = slot;
      const when = timesIn(timezone ?? "UTC").when(at.getTime(), clock.now());
      says.push(`The post goes out ${when}.`);
      const label = slots.find(({ id }) => id === slotId)?.label;
      if (label) says.push(`It is the slot “${label}”.`);
    }
    return says.filter((one) => one !== "").join(" ");
  }
  /** The newest first. */
  const recentTitles = () =>
    [...copy().posts.values()]
      .toSorted((one, other) => other.changedAt.localeCompare(one.changedAt))
      .map(({ state }) => state.title.trim().slice(0, MOST_OF_ONE))
      .filter((title) => title !== "")
      .slice(0, MOST_TITLES);

  return {
    findIdeas: (wish, asking) =>
      pay(asking, queries.AI_IDEAS, WRITING, () =>
        wishes(asking.request, () =>
          Promise.resolve({
            theme: themeOf(wish),
            ...{ recentTitles: recentTitles(), count: IDEAS },
          }),
        ),
      ),
    writeDraft: (brief, asking) =>
      pay(asking, queries.AI_DRAFT, WRITING, () => ({ brief })),
    rewrite: (wish, asking) =>
      pay(asking, queries.AI_REWRITE, WRITING, () => wish),
    writeTeasers: (wish, asking) =>
      pay(asking, queries.AI_TEASERS, WRITING, () => wish),
    checkText: (post, asking) =>
      pay(asking, queries.AI_CHECK, WRITING, () => post),
    writeImagePrompt: (post, asking) =>
      pay(asking, queries.AI_IMAGE_PROMPT, WRITING, async (until) => ({
        ...post,
        // It is a text like the others, so nobody is asked about its price.
        acceptedMaxUsd: await prices(asking.request, async () => {
          const query = queries.AI_PRICE_IMAGE_PROMPT;
          const about = { limit: LISTS, signal: asking.signal };
          const price = call<{ maxUsd: number }>(until, query, post, about);
          return (await price).maxUsd;
        }),
      })),

    keptAnswer: (request) =>
      run(async (until): Promise<Kept> => {
        const { state, code, error, ...answers } = await call<Answered>(
          ...([until, queries.AI_ANSWER, { request }] as const),
        );
        if (state === "RUNNING") return { is: "running" };
        if (state === "UNKNOWN") return { is: "gone" };
        if (state === "FAILED") {
          const no = new Refused(error ?? "", code ?? "FAILED");
          const latest = () => Promise.resolve(null);
          // The server has answered.
          const page = { latest, isOnline: () => true };
          return { is: "failed", why: await refusalFrom(no, {}, page) };
        }
        const there = Object.entries(answers).filter(([, one]) => one !== null);
        return { is: "there", answers: Object.fromEntries(there) };
      }),
  };
}
