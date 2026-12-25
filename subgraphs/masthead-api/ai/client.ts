/**
 * OpenRouter's interface: chat, images and videos. Every paid call is sent
 * once, whatever comes of it, and says what it cost.
 */
import { z } from "zod";
import type { AiDeps, Environment } from "./deps.js";
import { noList, refused } from "./problems.js";
import {
  costOf,
  failureOf,
  hasSearched,
  readJson,
  readUpTo,
  TooLarge,
  whyNoAnswer,
  withoutAnswer,
  type Answer,
  type NoAnswer,
  type Outcome,
} from "./request.js";
import { accessTo, serviceFrom, type Access } from "./service.js";

const MB = 1024 * 1024;

const TEXT_DEADLINE = 90_000;
const IMAGE_DEADLINE = 180_000;
/** For what only starts something or asks about it, and for lists. */
export const SHORT_DEADLINE = 60_000;
export const DOWNLOAD_DEADLINE = 300_000;

const MAX_TEXT_BYTES = 4 * MB;
const MAX_IMAGES_BYTES = 128 * MB;
const MAX_VIDEO_BYTES = 100 * MB;

/** Text and images go only to providers that keep nothing. */
const KEEP_NOTHING = { zdr: true, data_collection: "deny" } as const;
/**
 * An account can switch a web search on for all its requests. It would cost
 * extra, and send parts of a post to somebody who promises nothing.
 */
const NO_SEARCH = [{ id: "web", enabled: false }] as const;
/** No provider makes videos without keeping them for a while. */
const NO_TRAINING = { data_collection: "deny" } as const;

export interface Message {
  role: "system" | "user";
  content: string;
}

export interface ChatRequest {
  model: string;
  messages: Message[];
  maxTokens: number;
  /** How much a model thinks first, where it can be told. */
  effort?: string;
}

export interface ImageRequest {
  model: string;
  prompt: string;
  count: number;
  resolution?: string;
  aspectRatio?: string;
  /** A picture to start from, as a `data:` address. */
  from?: string;
}

export interface VideoRequest {
  model: string;
  prompt: string;
  seconds: number;
  resolution: string;
  aspectRatio: string;
  /** Left out for a model that has no choice. */
  audio?: boolean;
  /** A picture to start with, as a `data:` address. */
  firstFrame?: string;
}

export interface VideoState {
  /** `pending`, `in_progress`, `completed`, `failed`, `cancelled`, `expired` */
  state: string;
  costUsd: number | null;
  /** Whether it failed because of content rules. */
  refused: boolean;
}

export type Client = ReturnType<typeof createClient>;

const Chat = z.object({
  choices: z
    .array(
      z.object({
        finish_reason: z.string().nullish().catch(null),
        message: z.object({
          content: z.string().nullish().catch(null),
          refusal: z.string().nullish().catch(null),
        }),
      }),
    )
    .min(1),
});

const Images = z.object({ data: z.array(z.unknown()) });
const Image = z.object({ b64_json: z.string().min(1) });
/** It becomes part of an address, so it may not lead anywhere else. */
const Started = z.object({ id: z.string().regex(/^[\w-][\w.:-]{0,199}$/) });
const Video = z.object({
  status: z.string(),
  error: z.unknown().optional(),
});

const imagePart = (url: string) => ({ type: "image_url", image_url: { url } });

export function createClient(
  { fetch, key, log }: Pick<AiDeps, "fetch" | "key" | "log">,
  env: Environment = process.env,
) {
  const isOpenRouter = () => serviceFrom(env).isOpenRouter;

  const send = (
    path: string,
    deadline: number,
    init: { method: "GET" | "POST"; key?: string; body?: object },
  ) =>
    fetch(`${serviceFrom(env).address}${path}`, {
      method: init.method,
      headers: {
        ...(init.key && { authorization: `Bearer ${init.key}` }),
        ...(init.body && { "content-type": "application/json" }),
      },
      ...(init.body && { body: JSON.stringify(init.body) }),
      // Nobody else gets the key or the text, wherever an answer points.
      redirect: "error",
      signal: AbortSignal.timeout(deadline),
    });

  async function post(
    what: string,
    path: string,
    access: string,
    deadline: number,
    max: number,
    body: object,
  ): Promise<Answer | NoAnswer> {
    try {
      const sent = await send(path, deadline, {
        method: "POST",
        key: access,
        body,
      });
      const answer = await readJson(sent, max);
      if (sent.status >= 400) log(`AI ${what}: answered ${sent.status}`);
      return answer;
    } catch (error) {
      const why = whyNoAnswer(error);
      log(`AI ${what}: ${why === "lost" ? "no clear answer" : "unreachable"}`);
      return why;
    }
  }

  return {
    /** The key for a publication's calls, or why there is none. */
    access: (publicationId: string): Promise<Access> =>
      accessTo(publicationId, key, env),

    async chat(
      access: string,
      { model, messages, maxTokens, effort }: ChatRequest,
    ): Promise<Outcome<{ text: string; cut: boolean }>> {
      const answer = await post(
        "text",
        "/chat/completions",
        access,
        TEXT_DEADLINE,
        MAX_TEXT_BYTES,
        {
          model,
          messages,
          max_tokens: maxTokens,
          ...(effort && { reasoning: { effort } }),
          plugins: NO_SEARCH,
          provider: KEEP_NOTHING,
        },
      );
      if (typeof answer === "string") return withoutAnswer(answer);
      const failure = failureOf(answer, { isOpenRouter: isOpenRouter() });
      if (failure) return failure;
      const costUsd = costOf(answer.body);
      const searched = hasSearched(answer.body);
      if (searched) {
        log(
          "AI text: a web search ran although this was asked for without one. Switch the web plugin off at openrouter.ai/settings/plugins, or let requests override it",
        );
      }
      const said = Chat.safeParse(answer.body);
      if (!said.success) return { ...withoutAnswer("lost"), costUsd, searched };
      const [{ finish_reason, message }] = said.data.choices;
      if (message.refusal || finish_reason === "content_filter") {
        return { ok: false, costUsd, searched, error: refused() };
      }
      return {
        ok: true,
        value: { text: message.content ?? "", cut: finish_reason === "length" },
        costUsd,
        searched,
      };
    },

    /** The files, as many as came. What is in them isn't checked here. */
    async images(
      access: string,
      request: ImageRequest,
    ): Promise<Outcome<Uint8Array<ArrayBuffer>[]>> {
      const answer = await post(
        "image",
        "/images",
        access,
        IMAGE_DEADLINE,
        MAX_IMAGES_BYTES,
        {
          model: request.model,
          prompt: request.prompt,
          n: request.count,
          ...(request.resolution && { resolution: request.resolution }),
          ...(request.aspectRatio && { aspect_ratio: request.aspectRatio }),
          ...(request.from && { input_references: [imagePart(request.from)] }),
          provider: KEEP_NOTHING,
        },
      );
      if (typeof answer === "string") return withoutAnswer(answer);
      const failure = failureOf(answer, {
        isOpenRouter: isOpenRouter(),
        failsFree: true,
      });
      if (failure) return failure;
      const listed = Images.safeParse(answer.body).data?.data ?? [];
      const files = listed.flatMap((one) => {
        const image = Image.safeParse(one).data;
        return image
          ? [new Uint8Array(Buffer.from(image.b64_json, "base64"))]
          : [];
      });
      return { ok: true, value: files, costUsd: costOf(answer.body) };
    },

    /** Starts a video and gives the id to ask about it by. */
    async startVideo(
      access: string,
      request: VideoRequest,
    ): Promise<Outcome<string>> {
      const { firstFrame } = request;
      const answer = await post(
        "video",
        "/videos",
        access,
        SHORT_DEADLINE,
        MAX_TEXT_BYTES,
        {
          model: request.model,
          prompt: request.prompt,
          duration: request.seconds,
          resolution: request.resolution,
          aspect_ratio: request.aspectRatio,
          ...(request.audio !== undefined && {
            generate_audio: request.audio,
          }),
          ...(firstFrame && {
            frame_images: [
              { ...imagePart(firstFrame), frame_type: "first_frame" },
            ],
          }),
          provider: NO_TRAINING,
        },
      );
      if (typeof answer === "string") return withoutAnswer(answer);
      const failure = failureOf(answer, {
        isOpenRouter: isOpenRouter(),
        opensJob: true,
      });
      if (failure) return failure;
      const started = Started.safeParse(answer.body);
      if (!started.success) return withoutAnswer("lost");
      return { ok: true, value: started.data.id, costUsd: null };
    },

    /** How a video is doing, or null if the service doesn't say. */
    async videoState(access: string, id: string): Promise<VideoState | null> {
      try {
        const path = `/videos/${encodeURIComponent(id)}`;
        const sent = await send(path, SHORT_DEADLINE, {
          method: "GET",
          key: access,
        });
        const { body } = await readJson(sent, MAX_TEXT_BYTES);
        const video = Video.safeParse(body);
        if (!sent.ok || !video.success) {
          log(`AI video state: answered ${sent.status}`);
          return null;
        }
        const { status, error } = video.data;
        const reason = error === undefined ? "" : JSON.stringify(error);
        return {
          state: status,
          costUsd: costOf(body),
          refused: /moderat|polic|safety|flagged/i.test(reason),
        };
      } catch {
        log("AI video state: no answer");
        return null;
      }
    },

    /** The finished file. "gone" is final, "later" may still change. */
    async videoFile(
      access: string,
      id: string,
    ): Promise<Uint8Array<ArrayBuffer> | "gone" | "too-large" | "later"> {
      try {
        const path = `/videos/${encodeURIComponent(id)}/content?index=0`;
        const sent = await send(path, DOWNLOAD_DEADLINE, {
          method: "GET",
          key: access,
        });
        if (sent.ok) return await readUpTo(sent, MAX_VIDEO_BYTES);
        log(`AI video file: answered ${sent.status}`);
        return sent.status === 410 ? "gone" : "later";
      } catch (error) {
        if (error instanceof TooLarge) return "too-large";
        log("AI video file: no answer");
        return "later";
      }
    },

    /** One of the public lists of models. */
    async list(path: string): Promise<unknown> {
      try {
        const sent = await send(path, SHORT_DEADLINE, { method: "GET" });
        if (sent.ok) {
          const { body } = await readJson(sent, MAX_IMAGES_BYTES);
          if (body !== undefined) return body;
        }
        log(`AI list: answered ${sent.status}`);
      } catch {
        log("AI list: no answer");
      }
      throw noList();
    },
  };
}
