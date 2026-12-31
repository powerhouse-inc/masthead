/**
 * What AI there is, and what is for admins: the models, the money and the
 * publication's own key.
 */
import type {
  BaseSubgraph,
  SchemaBuilder,
  SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph } from "document-model";
import { can } from "../../../lib/roles.js";
import { defaultFor } from "../ai/defaults.js";
import { maxPrice, type ModelOf, type OptionsOf } from "../ai/models.js";
import { keyRefused, tooBusy, unreachable } from "../ai/problems.js";
import { privacyOf } from "../ai/privacy.js";
import { serviceFrom } from "../ai/service.js";
import type { Kind } from "../ai/tables.js";
import { isAnswer } from "../errors.js";
import { CALL, DONE } from "../shared.js";
import { asked, checkedIds, ownerOf, type Asked } from "./common.js";
import { changeKey, videosAtStake } from "./keys.js";
import { leftOf, videoById } from "./media.js";
import { keyMalformed, MASTER_KEY, ownKeyUnused } from "./problems.js";
import { keptAnswer } from "./requests.js";
import {
  MastheadAi,
  MastheadAiAnswer,
  MastheadAiBudget,
  MastheadAiKind,
  MastheadAiOffer,
} from "./schema.js";
import { hasMasterKey, open, seal } from "./secrets.js";

const KEY_DEADLINE = 30_000;
const OPERATOR = "whoever looks after your workspace";

const KINDS = { TEXT: "text", IMAGE: "image", VIDEO: "video" } as const;
const NEEDS = {
  text: "useTextAi",
  image: "useImageAi",
  video: "useVideoAi",
} as const;

const chosenId = ({ member, env }: Asked, kind: Kind) =>
  member.publication.state.global[`${kind}Model`]?.trim() ||
  defaultFor(kind, env);

const NO_CHOICES = {
  aspectRatios: null,
  resolutions: null,
  seconds: null,
  audioChoice: null,
  takesImage: null,
};

/** What the page can offer to choose with this model. */
function choicesOf(model: ModelOf<Kind>) {
  if (model.kind === "text") return NO_CHOICES;
  const shapes = {
    aspectRatios: [...model.aspectRatios],
    resolutions: [...model.resolutions],
  };
  return model.kind === "image"
    ? { ...NO_CHOICES, ...shapes, takesImage: model.takesImage }
    : {
        ...shapes,
        seconds: [...model.seconds],
        audioChoice: model.hasAudioChoice,
        takesImage: model.takesFirstFrame,
      };
}

/** The model that a publication uses, and what to say about privacy. */
async function modelFor(to: Asked, kind: Kind, isOnlyShown: boolean) {
  const { publicationId } = ownerOf(to);
  const { models } = to.kit;
  try {
    if (isOnlyShown) {
      const known = await models.lastKnown(kind, publicationId);
      const note = privacyOf(kind, known, to.env);
      return {
        model: known?.id ?? chosenId(to, kind),
        name: known?.name ?? chosenId(to, kind),
        privacy: note.text,
        privacySource: note.source,
        providerMayKeep: known?.providerMayKeep ?? null,
        problem: null,
        ...NO_CHOICES,
      };
    }
    const model = await models.chosen(kind, publicationId);
    const note = privacyOf(kind, model, to.env);
    return {
      model: model.id,
      name: model.name,
      privacy: note.text,
      privacySource: note.source,
      providerMayKeep: model.providerMayKeep,
      problem: null,
      ...choicesOf(model),
    };
  } catch (error) {
    if (!isAnswer(error)) throw error;
    return {
      model: chosenId(to, kind),
      name: chosenId(to, kind),
      privacy: null,
      privacySource: null,
      providerMayKeep: null,
      problem: error.message,
      ...NO_CHOICES,
    };
  }
}

const ownKeyOf = (to: Asked) =>
  to.db
    .selectFrom("keys")
    .selectAll()
    .where("publication_id", "=", ownerOf(to).publicationId)
    .executeTakeFirst();

/**
 * Whether AI is there for a publication, with whose key, and what isn't. The
 * models come from the service. For what is `isOnlyShown`, on pages that are open
 * all day, nobody outside is asked: it has what the last list said, and no
 * models without a key.
 */
export async function whatThereIs(to: Asked, isOnlyShown = false) {
  const { env, member } = to;
  const missing: string[] = [];
  /** Why there is no AI, and why there can't be an own key. */
  let whyNone: string | null = null;
  let whyNoOwnKey: string | null = null;
  const own = await ownKeyOf(to);
  let key: "OWN" | "SERVER" | null = null;
  let isOpenRouter = true;
  try {
    isOpenRouter = serviceFrom(env).isOpenRouter;
    if (own && isOpenRouter) {
      open(own, ownerOf(to).publicationId, env);
      key = "OWN";
    } else {
      await to.kit.client.access(ownerOf(to).publicationId);
      key = "SERVER";
    }
  } catch (error) {
    if (!isAnswer(error)) throw error;
    whyNone = error.message;
    missing.push(whyNone);
  }
  if (!isOpenRouter) whyNoOwnKey = ownKeyUnused().message;
  else if (!hasMasterKey(env)) {
    whyNoOwnKey = `An admin can't save a key of the publication's own yet, because keys can't be kept safe here. Ask ${OPERATOR} to set that up.`;
    if (!own) missing.push(whyNoOwnKey);
  }
  if (!to.files()) {
    missing.push(
      `Images and videos have no place for their files. Ask ${OPERATOR} to look at Masthead's log.`,
    );
  }
  const isShown = key !== null || !isOnlyShown;
  const allowed = async (kind: Kind) =>
    isShown && can(member.actor.role, NEEDS[kind], false)
      ? modelFor(to, kind, isOnlyShown)
      : null;
  const [text, image, video] = await Promise.all(
    (["text", "image", "video"] as const).map(allowed),
  );
  return {
    available: key !== null,
    key,
    ownKeySet: own !== undefined,
    canSaveOwnKey: isOpenRouter && hasMasterKey(env),
    missing,
    whyNone,
    whyNoOwnKey,
    text,
    image,
    video,
    ...(can(member.actor.role, "manageSettings", false)
      ? await videosAtStake(to, ownerOf(to).publicationId, isOpenRouter)
      : { videosLostOnNewKey: null, videosLostOnKeyRemoval: null }),
  };
}

/** Asks the service about a key, which costs nothing. Nothing of it is kept. */
async function tryKey({ fetch, env }: Asked, key: string): Promise<void> {
  let status: number;
  try {
    const response = await fetch(`${serviceFrom(env).address}/key`, {
      headers: { authorization: `Bearer ${key}` },
      redirect: "error",
      signal: AbortSignal.timeout(KEY_DEADLINE),
    });
    status = response.status;
    await response.body?.cancel();
  } catch {
    // Without its reason, which may quote the request.
    throw unreachable();
  }
  if (status === 401 || status === 403) throw keyRefused();
  if (status === 429) throw tooBusy();
  if (status !== 200) throw unreachable();
}

/** The most that one call of the usual kind can cost, to compare models by. */
function reference(model: ModelOf<Kind>) {
  switch (model.kind) {
    case "text": {
      const options: OptionsOf<"text"> = {
        inputBytes: 8_000,
        maxTokens: Math.min(8_000, model.maxOutputTokens),
      };
      return {
        maxUsd: maxPrice("text", model, options),
        priceFor: "one request for a draft of about 1,000 words",
      };
    }
    case "image": {
      const resolution = model.resolutions.includes("1K")
        ? "1K"
        : model.resolutions.at(0);
      return {
        maxUsd: maxPrice("image", model, { count: 1, resolution }),
        priceFor: "one image",
      };
    }
    case "video": {
      const seconds =
        model.seconds.find((one) => one >= 5) ?? model.seconds.at(-1) ?? 0;
      const resolution = model.resolutions.includes("720p")
        ? "720p"
        : model.resolutions[0];
      const aspectRatio = model.aspectRatios.includes("16:9")
        ? "16:9"
        : model.aspectRatios[0];
      return {
        maxUsd: maxPrice("video", model, {
          seconds,
          resolution,
          aspectRatio,
          audio: true,
        }),
        priceFor: `a video of ${seconds} seconds at ${resolution}`,
      };
    }
  }
}

export const adminEntries = <TSubgraph extends BaseSubgraph>(
  schema: SchemaBuilder<TSubgraph>,
): SubgraphSchemaEntry<TSubgraph>[] => [
  schema.query("mastheadAi", {
    description: "Whether AI is there for the publication, with whose key.",
    args: { ...CALL },
    type: ph.ref(MastheadAi, { required: true }),
    resolve: async (call) => whatThereIs(await asked(call)),
  }),

  schema.query("mastheadAiAnswer", {
    description: "What the caller's request has come to, kept for a day.",
    args: { ...CALL, request: ph.String({ required: true }) },
    type: ph.ref(MastheadAiAnswer, { required: true }),
    resolve: async (call) => {
      const to = await asked(call);
      checkedIds(call.args.request);
      const kept = await keptAnswer(to, ownerOf(to), call.args.request);
      const { state, action, code, error } = kept;
      const nothing = {
        state,
        action,
        code,
        error,
        ideas: null,
        draft: null,
        rewrite: null,
        teasers: null,
        check: null,
        imagePrompt: null,
        images: null,
        video: null,
      };
      // Somebody whose role has changed gets no more than they may make.
      if (!action) return nothing;
      const needs =
        action === "video"
          ? "useVideoAi"
          : action === "images" || action === "imagePrompt"
            ? "useImageAi"
            : "useTextAi";
      if (!can(to.member.actor.role, needs, false)) {
        return { ...nothing, state: "UNKNOWN" as const, action: null };
      }
      if (state !== "DONE") return nothing;
      if (action === "video") {
        const { jobId } = kept.answer as { jobId: string };
        return { ...nothing, video: await videoById(to, jobId) };
      }
      return { ...nothing, [action]: kept.answer };
    },
  }),

  schema.query("mastheadAiModels", {
    description: "The models that can be chosen, with price and privacy.",
    args: { ...CALL, kind: ph.ref(MastheadAiKind, { required: true }) },
    type: ph.list(ph.ref(MastheadAiOffer, { required: true }), {
      required: true,
    }),
    resolve: async (call) => {
      const to = await asked(call, "manageSettings");
      const kind = KINDS[call.args.kind];
      const models = await to.kit.models.offered(
        kind,
        ownerOf(to).publicationId,
      );
      const chosen = chosenId(to, kind);
      const fallback = defaultFor(kind, to.env);
      return models.map((model) => {
        const note = privacyOf(kind, model, to.env);
        return {
          id: model.id,
          name: model.name,
          ...reference(model),
          privacy: note.text,
          privacySource: note.source,
          providerMayKeep: model.providerMayKeep,
          isDefault: model.id === fallback,
          isChosen: model.id === chosen,
        };
      });
    },
  }),

  schema.query("mastheadAiBudget", {
    description: "What AI has cost this month, and the failed videos.",
    args: { ...CALL },
    type: ph.ref(MastheadAiBudget, { required: true }),
    resolve: async (call) => {
      const to = await asked(call, "manageSettings");
      const { publicationId } = ownerOf(to);
      const spending = await to.kit.budget.spending(publicationId);
      const own = await ownKeyOf(to);
      return {
        ...spending,
        leftUsd: leftOf(spending),
        serverLimitReached: !own && spending.serverLimitReached,
      };
    },
  }),

  schema.mutation("mastheadAiCorrect", {
    description: "Says what a failed video really cost.",
    args: {
      ...CALL,
      reservationId: ph.OID({ required: true }),
      actualUsd: ph.Float({ required: true }),
    },
    type: DONE,
    resolve: async (call) => {
      const to = await asked(call, "manageSettings");
      const { reservationId, actualUsd } = call.args;
      checkedIds(reservationId);
      await to.kit.budget.correct(reservationId, actualUsd, ownerOf(to));
      return true;
    },
  }),

  schema.mutation("mastheadAiSetKey", {
    description:
      "Sets the publication's own OpenRouter key. It is tried, and never given back.",
    args: { ...CALL, key: ph.String({ required: true }) },
    type: DONE,
    resolve: async (call) => {
      const to = await asked(call, "manageSettings");
      const key = call.args.key.trim();
      if (!/^[\x21-\x7e]{1,500}$/.test(key)) throw keyMalformed();
      if (!serviceFrom(to.env).isOpenRouter) throw ownKeyUnused();
      const { publicationId, actorId } = ownerOf(to);
      // Before the key leaves: without a master key it couldn't be kept.
      const sealed = seal(key, publicationId, to.env);
      await tryKey(to, key);
      const row = {
        ...sealed,
        set_by: actorId,
        set_at: to.now().toISOString(),
      };
      await changeKey(to, publicationId, key, () =>
        to.db
          .insertInto("keys")
          .values({ publication_id: publicationId, ...row })
          .onConflict((conflict) =>
            conflict.column("publication_id").doUpdateSet(row),
          )
          .execute(),
      );
      return true;
    },
  }),

  schema.mutation("mastheadAiRemoveKey", {
    description: "Removes the publication's own key.",
    args: { ...CALL },
    type: DONE,
    resolve: async (call) => {
      const to = await asked(call, "manageSettings");
      const { publicationId } = ownerOf(to);
      await changeKey(to, publicationId, null, () =>
        to.db
          .deleteFrom("keys")
          .where("publication_id", "=", publicationId)
          .execute(),
      );
      return true;
    },
  }),
];
