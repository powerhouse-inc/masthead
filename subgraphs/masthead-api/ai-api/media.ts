/** Images and videos: their price first, then the call, then the file. */
import type {
  BaseSubgraph,
  SchemaBuilder,
  SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph } from "document-model";
import { ChannelNotFound } from "../../../document-models/publication/v1/errors.js";
import { moduleById } from "../../../integrations/registry.js";
import { makeImages, planImages, type Shape } from "../ai/images.js";
import { jobsOf, type VideoJob } from "../ai/jobs.js";
import { fromMicros, toMicros } from "../ai/money.js";
import { KEY_CHANGE, PRICE_CHANGE } from "../ai/notes.js";
import { planVideo, startVideo } from "../ai/videos.js";
import { refusal } from "../errors.js";
import { withLock } from "../locks.js";
import { CALL } from "../shared.js";
import {
  asked,
  askerOf,
  atMost,
  checkedIds,
  LENGTHS,
  ownerOf,
  paid,
  PAID,
  type Asked,
} from "./common.js";
import { ownFile, requireFiles, requirePost, sourceImage } from "./files.js";
import { videoRunning } from "./problems.js";
import {
  MastheadAiFile,
  MastheadAiImages,
  MastheadAiPlan,
  MastheadAiVideo,
} from "./schema.js";

const SHAPE = { shape: ph.String(), channelId: ph.OID() };
const VIDEO = {
  seconds: ph.Int({ required: true }),
  ...SHAPE,
  resolution: ph.String(),
  audio: ph.Boolean(),
};

/** The shape that was named, or else what the channel takes. */
function shapeOf(
  { member }: Asked,
  kind: "image" | "video",
  { shape, channelId }: { shape?: string | null; channelId?: string | null },
): Shape | undefined {
  atMost(LENGTHS.shape, shape);
  if (shape) return shape;
  if (!channelId) return undefined;
  const channel = member.publication.state.global.channels.find(
    (one) => one.id === channelId,
  );
  const rule = channel && moduleById(channel.moduleId)?.content[kind];
  if (!rule) throw refusal(new ChannelNotFound());
  return rule.use === "none" ? undefined : rule.aspectRatio;
}

/** What is left for a call, beside its price. */
async function budgetFor({ kit, member }: Asked) {
  const { id } = member.publication.header;
  const spending = await kit.budget.spending(id);
  const { own } = (await kit.client.access(id).catch(() => null)) ?? {};
  return {
    limitUsd: spending.limitUsd,
    leftUsd: leftOf(spending),
    serverLimitReached: !own && spending.serverLimitReached,
    note: PRICE_CHANGE,
  };
}

export function leftOf({
  limitUsd,
  usedUsd,
  reservedUsd,
}: {
  limitUsd: number;
  usedUsd: number;
  reservedUsd: number;
}): number {
  const left = toMicros(limitUsd) - toMicros(usedUsd) - toMicros(reservedUsd);
  return fromMicros(Math.max(0, left));
}

const videoOf = (job: VideoJob) => ({
  id: job.id,
  postId: job.postId,
  state: job.state,
  message: job.message,
  file: job.file,
  createdAt: job.createdAt,
});

/** The person's own video jobs of a post. */
async function ownVideos(to: Asked, postId: string) {
  const { publicationId, actorId } = ownerOf(to);
  const jobs = await jobsOf(to.kit, publicationId, postId);
  return jobs.filter((job) => job.actorId === actorId).map(videoOf);
}

/** A video job by its id, as it is now. */
export async function videoById(to: Asked, jobId: string) {
  const { publicationId, actorId } = ownerOf(to);
  const found = await to.kit.db
    .selectFrom("jobs")
    .select("post_id")
    .where("id", "=", jobId)
    .where("publication_id", "=", publicationId)
    .where("actor_id", "=", actorId)
    .executeTakeFirst();
  if (!found) return null;
  const videos = await ownVideos(to, found.post_id);
  return videos.find((video) => video.id === jobId) ?? null;
}

/** Whether one of the person's videos is still being made. */
async function hasRunning(to: Asked) {
  const { publicationId, actorId } = ownerOf(to);
  const job = await to.kit.db
    .selectFrom("jobs")
    .select("id")
    .where("publication_id", "=", publicationId)
    .where("actor_id", "=", actorId)
    .where("state", "in", ["STARTING", "RUNNING"])
    .executeTakeFirst();
  return job !== undefined;
}

export const mediaEntries = <TSubgraph extends BaseSubgraph>(
  schema: SchemaBuilder<TSubgraph>,
): SubgraphSchemaEntry<TSubgraph>[] => [
  schema.query("mastheadAiPlanImages", {
    description: "What images would cost, and what is left. It costs nothing.",
    args: {
      ...CALL,
      count: ph.Int({ required: true }),
      ...SHAPE,
      resolution: ph.String(),
      withImage: ph.Boolean(),
    },
    type: ph.ref(MastheadAiPlan, { required: true }),
    resolve: async (call) => {
      const to = await asked(call, "useImageAi");
      const { count, resolution, withImage } = call.args;
      atMost(LENGTHS.shape, resolution);
      const plan = await planImages(to.kit, ownerOf(to).publicationId, {
        count,
        shape: shapeOf(to, "image", call.args),
        resolution: resolution ?? undefined,
        withImage: withImage ?? false,
      });
      return {
        ...(await budgetFor(to)),
        model: plan.model.id,
        maxUsd: plan.maxUsd,
        usualUsd: plan.usualUsd,
        aspectRatio: plan.aspectRatio ?? null,
        resolution: plan.resolution ?? null,
        seconds: null,
        audio: null,
        keyNote: null,
      };
    },
  }),

  schema.mutation("mastheadAiImages", {
    description:
      "Makes 1 to 4 images, which only the caller can open until one is in a post.",
    args: {
      ...PAID,
      count: ph.Int({ required: true }),
      prompt: ph.String(),
      title: ph.String(),
      excerpt: ph.String(),
      text: ph.String(),
      ...SHAPE,
      resolution: ph.String(),
      fromRef: ph.String(),
      fromPostId: ph.OID(),
    },
    type: ph.ref(MastheadAiImages, { required: true }),
    resolve: async (call) => {
      const to = await asked(call, "useImageAi");
      const { args, request } = call;
      const title = args.title ?? "";
      const excerpt = args.excerpt ?? "";
      const text = args.text ?? "";
      atMost(LENGTHS.title, title);
      atMost(LENGTHS.excerpt, excerpt);
      atMost(LENGTHS.text, text);
      atMost(LENGTHS.shape, args.resolution);
      checkedIds(args.fromRef, args.fromPostId);
      const shape = shapeOf(to, "image", args);
      requireFiles(to);
      return paid(to, args, "images", async () => {
        const from = args.fromRef
          ? await sourceImage(
              to,
              request,
              to.member,
              args.fromRef,
              args.fromPostId,
            )
          : undefined;
        const made = await makeImages(to.kit, {
          ...askerOf(to),
          count: args.count,
          prompt: args.prompt ?? undefined,
          post: title || text ? { title, excerpt, text } : undefined,
          shape,
          resolution: args.resolution ?? undefined,
          from,
        });
        const { publicationId, actorId } = ownerOf(to);
        await to.db
          .insertInto("files")
          .values(
            made.images.map(({ ref }) => ({
              publication_id: publicationId,
              actor_id: actorId,
              ref,
              created_at: to.now().toISOString(),
            })),
          )
          .onConflict((conflict) => conflict.doNothing())
          .execute();
        return made;
      });
    },
  }),

  schema.query("mastheadAiPlanVideo", {
    description: "What a video would cost, and what is left. It costs nothing.",
    args: { ...CALL, ...VIDEO, withImage: ph.Boolean() },
    type: ph.ref(MastheadAiPlan, { required: true }),
    resolve: async (call) => {
      const to = await asked(call, "useVideoAi");
      const { seconds, resolution, audio, withImage } = call.args;
      atMost(LENGTHS.shape, resolution);
      const plan = await planVideo(to.kit, ownerOf(to).publicationId, {
        seconds,
        shape: shapeOf(to, "video", call.args),
        resolution: resolution ?? undefined,
        audio: audio ?? undefined,
        withImage: withImage ?? false,
      });
      return {
        ...(await budgetFor(to)),
        model: plan.model.id,
        maxUsd: plan.maxUsd,
        usualUsd: plan.usualUsd,
        aspectRatio: plan.options.aspectRatio,
        resolution: plan.options.resolution,
        seconds: plan.options.seconds,
        audio: plan.options.audio,
        keyNote: KEY_CHANGE,
      };
    },
  }),

  schema.mutation("mastheadAiVideo", {
    description:
      "Starts a video for a post, at a price that the caller accepts.",
    args: {
      ...PAID,
      postId: ph.OID({ required: true }),
      prompt: ph.String({ required: true }),
      ...VIDEO,
      firstFrameRef: ph.String(),
      acceptedMaxUsd: ph.Float({ required: true }),
    },
    type: ph.ref(MastheadAiVideo, { required: true }),
    resolve: async (call) => {
      const to = await asked(call, "useVideoAi");
      const { args, request } = call;
      checkedIds(args.postId, args.firstFrameRef);
      atMost(LENGTHS.id, args.postId);
      atMost(LENGTHS.shape, args.resolution);
      const shape = shapeOf(to, "video", args);
      requireFiles(to);
      await requirePost(request, to.member, args.postId);
      const { publicationId, actorId } = ownerOf(to);
      const { jobId } = await paid(to, args, "video", () =>
        // Two clicks with two ids must not both pass the look.
        withLock(`ai-video:${publicationId}:${actorId}`, async () => {
          if (await hasRunning(to)) throw videoRunning();
          const firstFrame = args.firstFrameRef
            ? await sourceImage(
                to,
                request,
                to.member,
                args.firstFrameRef,
                args.postId,
              )
            : undefined;
          const job = await startVideo(to.kit, {
            ...askerOf(to),
            postId: args.postId,
            prompt: args.prompt,
            seconds: args.seconds,
            shape,
            resolution: args.resolution ?? undefined,
            audio: args.audio ?? undefined,
            firstFrame,
            acceptedMaxUsd: args.acceptedMaxUsd,
          });
          return { jobId: job.id };
        }),
      );
      const video = await videoById(to, jobId);
      if (!video) throw new Error("A video's job is gone");
      return video;
    },
  }),

  schema.query("mastheadAiVideos", {
    description: "The caller's videos of a post, the newest first.",
    args: { ...CALL, postId: ph.OID({ required: true }) },
    type: ph.list(ph.ref(MastheadAiVideo, { required: true }), {
      required: true,
    }),
    resolve: async (call) => {
      const to = await asked(call, "useVideoAi");
      return ownVideos(to, call.args.postId);
    },
  }),

  schema.query("mastheadAiFile", {
    description:
      "A part of an image or video that the caller asked for, in base64.",
    args: {
      ...CALL,
      ref: ph.String({ required: true }),
      offset: ph.Int({ required: true }),
    },
    type: ph.ref(MastheadAiFile, { required: true }),
    resolve: async (call) => {
      const to = await asked(call, "useImageAi");
      checkedIds(call.args.ref);
      return ownFile(to, to.member, call.args.ref, call.args.offset);
    },
  }),
];
