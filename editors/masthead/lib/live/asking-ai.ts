/** What admins have to know of the AI: its models, its money and its key. */
import type {
  AiActions,
  AiKind,
  AiModel,
  AiOffer,
  AiSpending,
  AiQuestions,
  FailedVideo,
} from "../newsroom.js";
import * as queries from "./queries.js";
import type { Work } from "./work.js";

const SLOW = 60_000;

interface Offered extends Omit<AiModel, "mayKeep"> {
  providerMayKeep: boolean;
  isDefault: boolean;
}
interface Budget extends Omit<AiSpending, "failedVideos"> {
  failedVideos: (Omit<FailedVideo, "id"> & { reservationId: string })[];
}

const kindOf = (kind: AiKind) => kind.toUpperCase();

export function aiActions(work: Work): Omit<AiActions, keyof AiQuestions> {
  const { call, change, run } = work;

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
