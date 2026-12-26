/** What the app shows of the AI, for one role in a publication. */
import type { BaseSubgraph } from "@powerhousedao/reactor-api";
import type { Member } from "../access.js";
import { driveOf } from "../permissions/find.js";
import { whatThereIs } from "./admin.js";
import { aiRuntime } from "./runtime.js";

/** The model that a publication uses for something. */
export interface AiUse {
  model: string;
  mayKeep: boolean;
  privacy: string;
  /** Why it can't be used now, and what to do. */
  problem: string | null;
}

export interface AiState {
  key: "SWITCHBOARD" | "PUBLICATION" | null;
  /** What to do so that there is AI. Null if there is. */
  missing: string | null;
  /** Why the publication can't keep a key of its own. Null if it can. */
  ownKeyMissing: string | null;
  /** Null for what the role may not use, and without AI. */
  text: AiUse | null;
  image: AiUse | null;
  video: AiUse | null;
  /** Null for all but admins. */
  videosLostOnNewKey: number | null;
  videosLostOnKeyRemoval: number | null;
}

const NOTHING = {
  ...{ key: null, ownKeyMissing: null, text: null, image: null, video: null },
  ...{ videosLostOnNewKey: null, videosLostOnKeyRemoval: null },
};

/** Until it is known. */
export const noAiYet = (): AiState => ({
  ...NOTHING,
  missing: "Masthead is still finding out what AI there is. Wait a moment.",
});

const KEYS = { OWN: "PUBLICATION", SERVER: "SWITCHBOARD" } as const;

export async function aiStateFor(
  subgraph: BaseSubgraph,
  actor: Member["actor"],
  publication: Member["publication"],
): Promise<AiState> {
  const runtime = await aiRuntime(subgraph);
  const drive = { id: driveOf(publication) };
  const member = { actor, publication, drive };
  const there = await whatThereIs({ ...runtime, member }, true);
  const { key, whyNone, whyNoOwnKey } = there;
  const { videosLostOnNewKey, videosLostOnKeyRemoval } = there;
  type Use = typeof there.text;
  const shown = (model: Use): AiUse | null =>
    model && {
      model: model.name,
      // Said only of a model that can be used.
      mayKeep: model.providerMayKeep ?? true,
      privacy: model.privacy ?? "",
      problem: model.problem,
    };
  return {
    key: key && KEYS[key],
    ...{ missing: whyNone, ownKeyMissing: whyNoOwnKey },
    ...{ text: shown(there.text), image: shown(there.image) },
    ...{
      video: shown(there.video),
      videosLostOnNewKey,
      videosLostOnKeyRemoval,
    },
  };
}
