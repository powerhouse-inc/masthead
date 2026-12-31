/** The pretended AI in memory: its models, its budget and its key. */
import { can } from "../../../lib/roles.js";
import { answer, fail } from "./memory-actions.js";
import type { Memory } from "./memory-newsroom.js";
import { memoryQuestions } from "./memory-suggestions.js";
import type {
  AiActions,
  AiAnswers,
  AiKind,
  AiOffer,
  AiSpending,
  AiState,
  AiUse,
  AiVideo,
  Answer,
  FailedVideo,
} from "./newsroom.js";

export interface SampleAi {
  offers: Readonly<Record<AiKind, AiOffer>>;
  /** Without the failed videos. */
  usedUsd: number;
  failedVideos: readonly FailedVideo[];
  /** Being made at this moment. */
  runningVideos: number;
  /** What every video that is made shows. */
  film?: () => Promise<Blob>;
}

const KINDS = [
  ["text", "useTextAi"],
  ["image", "useImageAi"],
  ["video", "useVideoAi"],
] as const;

const NOTHING: AiOffer = { models: [], usualId: "" };
const NO_AI: SampleAi = {
  offers: { text: NOTHING, image: NOTHING, video: NOTHING },
  usedUsd: 0,
  failedVideos: [],
  runningVideos: 0,
};

const NO_KEY =
  "The AI needs a key of OpenRouter. Whoever looks after your workspace can set one up for everybody, or you save a key of your own.";

/** Typed as the key, it makes the pretended OpenRouter say no. */
const WRONG = "wrong";

/** What the server knows, whoever asks. */
export const createAiServer = (
  isOnSwitchboard: boolean,
  sample: SampleAi = NO_AI,
  limitUsd: () => number = () => 0,
) => {
  let paidUsd = sample.usedUsd;
  const server = {
    ...{ sample, isOnSwitchboard, limitUsd },
    hasOwn: false,
    failedVideos: sample.failedVideos,
    /** Each question by who asked and its request. */
    asked: new Map<string, Asked>(),
    made: new Map<string, { by: string; file: File }>(),
    /** The newest first. */
    videos: [] as Video[],
    /** How many images there were. */
    drawn: 0,
    pay: (usd: number) => void (paidUsd += usd),
    spentUsd: () =>
      server.failedVideos.reduce(
        (sum, { countedUsd, correctedUsd }) =>
          sum + (correctedUsd ?? countedUsd),
        paidUsd,
      ),
    reservedUsd: () =>
      server.videos
        .filter(({ shown }) => shown.state === "RUNNING")
        .reduce((sum, { maxUsd }) => sum + maxUsd, 0),
    async film(): Promise<File> {
      const film = (await sample.film?.()) ?? new Blob(["a film"]);
      return new File([film], "made.mp4", { type: "video/mp4" });
    },
  };
  return server;
};
export type AiServer = ReturnType<typeof createAiServer>;

interface Asked {
  /** Which kind of answer it is, for whoever comes back for it. */
  kind: keyof AiAnswers | null;
  isOver: boolean;
  answering: Promise<Answer<unknown>>;
}
interface Video {
  by: string;
  startedAt: number;
  maxUsd: number;
  shown: AiVideo;
}

/** For the person at one desk. */
export function memoryAi(
  memory: Memory,
  changed: () => void,
  server: AiServer,
) {
  const { sample } = server;

  const useOf = (kind: AiKind): AiUse => {
    const { models, usualId } = sample.offers[kind];
    const id = memory.publication().state[`${kind}Model`] ?? usualId;
    const model = models.find((one) => one.id === id);
    if (model) {
      const { name, mayKeep, privacy } = model;
      return { model: name, mayKeep, privacy, problem: null };
    }
    const problem = `${id} isn’t offered any more. An admin has to choose another one.`;
    return { model: id, mayKeep: true, privacy: "", problem };
  };
  const state = (): AiState => {
    const { role } = memory.me();
    const key = server.hasOwn
      ? "PUBLICATION"
      : server.isOnSwitchboard
        ? "SWITCHBOARD"
        : null;
    const kinds = KINDS.filter(([, doing]) => can(role, doing, false));
    const isAdmin = can(role, "manageSettings", false);
    const running = isAdmin ? sample.runningVideos : null;
    return {
      key,
      missing: key === null ? NO_KEY : null,
      ownKeyMissing: null,
      uses:
        key === null
          ? {}
          : Object.fromEntries(kinds.map(([kind]) => [kind, useOf(kind)])),
      videosLostOnNewKey: running,
      // Without an own key, there is none to remove.
      videosLostOnKeyRemoval: isAdmin && !server.hasOwn ? 0 : running,
    };
  };
  const spending = (): AiSpending => ({
    month: memory.iso().slice(0, 7),
    usedUsd: server.spentUsd(),
    reservedUsd: server.reservedUsd(),
    limitUsd: server.limitUsd(),
    serverLimitReached: false,
    failedVideos: server.failedVideos,
  });
  const forAdmins = <T>(task: () => T) =>
    answer(memory, () => {
      if (!can(memory.me().role, "manageSettings", false)) {
        throw fail("FORBIDDEN");
      }
      return task();
    });

  const actions: AiActions = {
    ...memoryQuestions(memory, server, {
      key: () => state().key !== null,
      missing: NO_KEY,
    }),
    aiModels: (kind) =>
      forAdmins(() => {
        const { missing } = state();
        if (missing !== null) throw fail("REFUSED", missing);
        return sample.offers[kind];
      }),
    aiSpending: () => forAdmins(spending),
    correctVideo: (id, costUsd) =>
      forAdmins(() => {
        const video = server.failedVideos.find((one) => one.id === id);
        if (!video) {
          throw fail("REFUSED", "This video isn’t in the list any more.");
        }
        if (!(costUsd >= 0) || costUsd > video.countedUsd) {
          const message =
            "Enter what it cost in dollars: 0 or more, and not more than it counts for now.";
          throw fail("INVALID", message);
        }
        server.failedVideos = server.failedVideos.map((one) =>
          one === video ? { ...one, correctedUsd: costUsd } : one,
        );
        return spending();
      }),
    saveAiKey: (key) =>
      forAdmins(() => {
        const typed = key.trim();
        if (typed === "" || typed === WRONG) {
          const message =
            "OpenRouter doesn’t know this key. Copy it again at openrouter.ai/settings/keys, whole and without spaces.";
          throw fail("INVALID", message);
        }
        server.hasOwn = true;
        changed();
      }),
    removeAiKey: () =>
      forAdmins(() => {
        server.hasOwn = false;
        changed();
      }),
  };
  return {
    actions,
    state,
    setSwitchboardKey(isThere: boolean) {
      server.isOnSwitchboard = isThere;
      changed();
    },
  };
}
