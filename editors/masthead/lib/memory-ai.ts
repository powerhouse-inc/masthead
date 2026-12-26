/** The pretended AI in memory: its models, its budget and its key. */
import { can } from "../../../lib/roles.js";
import { answer, fail } from "./memory-actions.js";
import type { Memory } from "./memory-newsroom.js";
import type {
  AiActions,
  AiKind,
  AiOffer,
  AiSpending,
  AiState,
  AiUse,
  FailedVideo,
} from "./newsroom.js";

export interface SampleAi {
  offers: Readonly<Record<AiKind, AiOffer>>;
  /** Without the failed videos. */
  usedUsd: number;
  failedVideos: readonly FailedVideo[];
  /** Being made at this moment. */
  runningVideos: number;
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
  "The AI needs a key of OpenRouter. Whoever runs this Switchboard can set OPENROUTER_API_KEY, or you save a key of your own.";

/** Typed as the key, it makes the pretended OpenRouter say no. */
const WRONG = "wrong";

/** What the server knows, whoever asks. */
export const createAiServer = (
  isOnSwitchboard: boolean,
  sample: SampleAi = NO_AI,
) => ({
  sample,
  isOnSwitchboard,
  hasOwn: false,
  failedVideos: sample.failedVideos,
});

/** For the person at one desk. */
export function memoryAi(
  memory: Memory,
  changed: () => void,
  server: ReturnType<typeof createAiServer>,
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
    usedUsd: server.failedVideos.reduce(
      (sum, { countedUsd, correctedUsd }) => sum + (correctedUsd ?? countedUsd),
      sample.usedUsd,
    ),
    reservedUsd: 0,
    limitUsd: memory.publication().state.monthlyBudgetUsd,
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
    findIdeas: () =>
      answer(memory, async () => {
        await memory.wait();
        await memory.wait();
        const had = new Set(
          memory.posts().map(({ state: { title } }) => title),
        );
        return memory.ideas().filter((title) => !had.has(title));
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
