/** What people ask the AI for, and what admins have to know of it. */
import type {
  AiActions,
  AiKind,
  AiModel,
  AiOffer,
  AiSpending,
  FailedVideo,
  SlotChoice,
} from "../newsroom.js";
import { timesIn } from "../time.js";
import * as queries from "./queries.js";
import type { Work } from "./work.js";

/** So many titles, and so much of each, the API takes. */
const MOST_TITLES = 100;
const MOST_OF_ONE = 300;
const COUNT = 3;
const SLOW = 60_000;

interface Offered extends Omit<AiModel, "mayKeep"> {
  providerMayKeep: boolean;
  isDefault: boolean;
}
interface Budget extends Omit<AiSpending, "failedVideos"> {
  failedVideos: (Omit<FailedVideo, "id"> & { reservationId: string })[];
}

const kindOf = (kind: AiKind) => kind.toUpperCase();

export function aiActions(work: Work): AiActions {
  const { call, change, clock, copy, run } = work;

  /** Which slot the ideas are for, in words. */
  function themeOf({ at, slotId }: SlotChoice): string {
    const { slots, timezone } = copy().publication.state;
    const label = slots.find(({ id }) => id === slotId)?.label;
    const when = timesIn(timezone ?? "UTC").when(at.getTime(), clock.now());
    const slot = label ? ` It is the slot “${label}”.` : "";
    return `The post goes out ${when}.${slot}`;
  }

  async function spending(until: number): Promise<AiSpending> {
    const { failedVideos, ...rest } = await call<Budget>(
      until,
      queries.AI_BUDGET,
    );
    return {
      ...rest,
      failedVideos: failedVideos.map(({ reservationId: id, ...video }) => ({
        ...{ id, ...video },
      })),
    };
  }

  return {
    findIdeas(slot) {
      // Sent again, it is the same request, and costs nothing more.
      const request = crypto.randomUUID();
      return run(async (until) => {
        const recentTitles = [...copy().posts.values()]
          .toSorted((one, other) =>
            other.changedAt.localeCompare(one.changedAt),
          )
          .map(({ state }) => state.title.trim().slice(0, MOST_OF_ONE))
          .filter((title) => title !== "")
          .slice(0, MOST_TITLES);
        const { ideas } = await call<{ ideas: { title: string }[] }>(
          until,
          queries.AI_IDEAS,
          { request, theme: themeOf(slot), recentTitles, count: COUNT },
          { limit: SLOW },
        );
        return ideas.map(({ title }) => title);
      });
    },
    aiModels: (kind) =>
      run(async (until): Promise<AiOffer> => {
        const models = await call<Offered[]>(
          ...([until, queries.AI_MODELS, { kind: kindOf(kind) }] as const),
          { limit: SLOW },
        );
        return {
          models: models.map(({ providerMayKeep, isDefault: _, ...model }) => ({
            ...model,
            mayKeep: providerMayKeep,
          })),
          usualId: models.find(({ isDefault }) => isDefault)?.id ?? "",
        };
      }),
    aiSpending: () => run(spending),
    correctVideo: (reservationId, actualUsd) =>
      run(async (until) => {
        const video = { reservationId, actualUsd };
        await change(until, queries.AI_CORRECT, video);
        return spending(until);
      }),
    saveAiKey: (key) =>
      run(async (until) => {
        await change(
          until,
          queries.AI_SET_KEY,
          { key },
          { limit: SLOW, isOnce: true },
        );
      }),
    removeAiKey: () =>
      run(async (until) => void (await change(until, queries.AI_REMOVE_KEY))),
  };
}
