/**
 * What the pretended AI makes: texts from what it is given, images that are
 * drawn here, and videos that take a while. All of it is paid for in the month,
 * once for each request, as on the API.
 */
import { generateId } from "document-model";
import { Post } from "../../../document-models/post/index.js";
import type { MediaRule } from "../../../integrations/types.js";
import { can, type Action as Doing } from "../../../lib/roles.js";
import { unlessGivenUp } from "./asking.js";
import { answer, fail, revisedIn } from "./memory-actions.js";
import type { AiServer } from "./memory-ai.js";
import { drawing } from "./memory-drawings.js";
import type { Memory } from "./memory-newsroom.js";
import {
  draftFrom,
  promptFor,
  remarksOn,
  rewritten,
  teaserFor,
} from "./memory-words.js";
import { atMost } from "./money.js";
import type {
  AiAnswers,
  AiChoice,
  AiKind,
  AiPrice,
  AiQuestions,
  AiVideo,
  Answer,
  Answering,
  Asking,
  ImagesWish,
  MadeFile,
  VideoWish,
} from "./newsroom.js";
import { refusalOf } from "./refusals.js";

export interface SampleIdea {
  title: string;
  brief: string;
}

const NEEDS = {
  ...{ text: "useTextAi", image: "useImageAi", video: "useVideoAi" },
} as const satisfies Record<AiKind, Doing>;
const SHAPES = ["1:1", "4:3", "3:4", "16:9", "9:16"];
/** What a text costs. The highest price is a few times that. */
const TEXT_USD = 0.012;
const MOST_TEXT_USD = 0.04;
/** So long a video takes, by the newsroom's clock. */
const VIDEO_TAKES = 40_000;
/** How long one waits for each, in answers of the server. */
const TEXT_WAITS = 6;
const IMAGE_WAITS = 12;

const PRICE_NOTE =
  "Prices can change within the hour, so a call can cost a little more than the highest price shown, and what it really cost counts toward the budget.";
const KEY_NOTE =
  "If the AI key is changed while a video is being made, the video can’t be fetched any more, and somebody has to look for it in the old key’s account.";

const cents = (usd: number) => Math.round(usd * 1e6) / 1e6;

/** The shape that comes closest to what a channel takes. */
function shapeFor(rule: MediaRule | undefined): string {
  if (!rule || rule.use === "none" || !rule.aspectRatio) return "16:9";
  const { min, max } = rule.aspectRatio;
  const fits = SHAPES.filter((shape) => {
    const [across, down] = shape.split(":").map(Number);
    return across / down >= min && across / down <= max;
  });
  return fits.includes("16:9") ? "16:9" : (fits.at(0) ?? "1:1");
}

export function memoryQuestions(
  memory: Memory,
  server: AiServer,
  has: { key: () => boolean; missing: string },
): AiQuestions {
  const think = async (times: number) => {
    for (let time = 0; time < times; time++) await memory.wait();
  };
  function assertMayUse(kind: AiKind) {
    if (!can(memory.me().role, NEEDS[kind], false)) throw fail("FORBIDDEN");
    if (!has.key()) throw fail("REFUSED", has.missing);
  }

  // ── money ─────────────────────────────────────────────────────────────
  const leftUsd = () =>
    Math.max(0, server.limitUsd() - server.spentUsd() - server.reservedUsd());
  function assertAffordable(maxUsd: number) {
    if (maxUsd <= leftUsd()) return;
    const message = `What is left of this month’s AI budget of ${atMost(server.limitUsd())} doesn’t cover the most that this can cost. Ask for less, such as fewer images or a shorter video. An admin can also raise the budget in settings.`;
    throw fail("REFUSED", message);
  }
  const modelOf = (kind: AiKind) => {
    const { models, usualId } = server.sample.offers[kind];
    const id = memory.publication().state[`${kind}Model`] ?? usualId;
    const model = models.find((one) => one.id === id);
    if (model) return model;
    throw fail("REFUSED", `The model ${id} isn’t offered any more.`);
  };
  const priceFor = (maxUsd: number, notes: string[]): AiPrice => ({
    ...{ maxUsd: cents(maxUsd), usualUsd: cents(maxUsd * 0.7) },
    ...{ limitUsd: server.limitUsd(), leftUsd: cents(leftUsd()) },
    ...{ serverLimitReached: false, fits: maxUsd <= leftUsd(), notes },
  });
  function imagesPrice({ count, resolution }: ImagesWish): AiPrice {
    const size = resolution === "2K" ? 1.5 : 1;
    return priceFor(modelOf("image").maxUsd * count * size, [PRICE_NOTE]);
  }
  function videoPrice({ seconds, resolution, audio }: VideoWish): AiPrice {
    const size = resolution === "1080p" ? 2 : 1;
    const sound = audio === false ? 0.7 : 1;
    const maxUsd = (modelOf("video").maxUsd * seconds * size * sound) / 5;
    return priceFor(maxUsd, [PRICE_NOTE, KEY_NOTE]);
  }
  function assertAccepted(maxUsd: number, accepted: number, what: string) {
    if (accepted >= maxUsd) return;
    const message = `${what} can cost up to ${atMost(maxUsd)}. Look at the price again.`;
    throw fail("REFUSED", message);
  }

  // ── a question ────────────────────────────────────────────────────────
  const nameOf = (request: string) => `${memory.me().id} ${request}`;

  /** Made once for each request, whoever has stopped waiting meanwhile. */
  function paid<T>(
    { request, signal }: Asking,
    kind: keyof AiAnswers | null,
    task: () => Promise<T>,
  ): Answering<T> {
    const name = nameOf(request);
    async function ask(): Promise<Answer<T>> {
      await memory.wait();
      if (!memory.isOnline()) {
        return { ok: false, error: refusalOf({ code: "OFFLINE" }) };
      }
      const before = server.asked.get(name);
      const asked = before ?? { kind, isOver: false, answering: make() };
      server.asked.set(name, asked);
      const loses = memory.losesAnswer();
      const given = (await asked.answering) as Answer<T>;
      asked.isOver = true;
      return loses
        ? { ok: false, error: refusalOf({ code: "UNHEARD" }) }
        : given;
    }
    const make = () => answer(memory, task);
    return unlessGivenUp(signal, ask());
  }
  const text = <T>(
    asking: Asking,
    kind: keyof AiAnswers | null,
    make: () => T,
  ) =>
    paid(asking, kind, async () => {
      assertMayUse("text");
      assertAffordable(MOST_TEXT_USD);
      const made = make();
      server.pay(TEXT_USD);
      await think(TEXT_WAITS);
      return { notes: [], ...made };
    });

  // ── files ─────────────────────────────────────────────────────────────
  function ownFile({ ref }: MadeFile): File {
    const made = server.made.get(ref);
    if (made?.by !== memory.me().id) {
      throw fail("REFUSED", "There is no such file of yours here.");
    }
    return made.file;
  }
  function keep(file: File, about: Omit<MadeFile, "ref" | "bytes">): MadeFile {
    const ref = `attachment://v1:${generateId()}` as const;
    server.made.set(ref, { by: memory.me().id, file });
    memory.keepFile(ref, file);
    return { ref, bytes: file.size, ...about };
  }

  /** What has become of the videos by now. */
  async function lookAtVideos() {
    for (const video of server.videos) {
      const isDone = memory.now() - video.startedAt >= VIDEO_TAKES;
      const isRunning = () => video.shown.state === "RUNNING";
      if (!isRunning() || !isDone) continue;
      const file = await server.film();
      if (!isRunning()) continue;
      const made = memory.as(video.by, () =>
        keep(file, { mimeType: "video/mp4" }),
      );
      video.shown = { ...video.shown, state: "READY", file: made };
      server.pay(video.maxUsd * 0.7);
    }
  }

  const choice = (kind: AiKind): AiChoice | null => {
    if (!can(memory.me().role, NEEDS[kind], false)) return null;
    const { privacy, mayKeep } = modelOf(kind);
    const isVideo = kind === "video";
    const none = { shapes: [], resolutions: [], seconds: [] };
    return {
      ...{ privacy, mayKeep, problem: null, ...none },
      ...(kind !== "text" && {
        shapes: isVideo ? ["16:9", "9:16", "1:1"] : SHAPES,
        resolutions: isVideo ? ["720p", "1080p"] : ["1K", "2K"],
        seconds: isVideo ? [5, 8, 10] : [],
      }),
      ...{ audioChoice: isVideo, takesImage: kind !== "text" },
    };
  };

  return {
    findIdeas: (_, asking) =>
      text(asking, null, () => {
        const had = new Set(
          memory.posts().map(({ state: { title } }) => title),
        );
        const ideas = memory
          .ideas()
          .filter(({ title }) => !had.has(title))
          .map((idea) => ({ ...idea, newLinks: [] }));
        return { ideas };
      }),
    writeDraft: (brief, asking) =>
      text(asking, "draft", () => {
        if (brief.trim() === "") {
          throw fail(
            "INVALID",
            "Write a brief first, so that AI knows what to draft.",
          );
        }
        return draftFrom(brief);
      }),
    rewrite: (wish, asking) =>
      text(asking, "rewrite", () => ({
        text: rewritten(wish.selection ?? wish.text, wish.instruction),
        ...{ gaps: [], newLinks: [] },
      })),
    writeTeasers: ({ channelIds, ...post }, asking) =>
      text(asking, "teasers", () => ({
        teasers: channelIds.flatMap((channelId, index) => {
          const module = memory.moduleOf(channelId);
          if (!module) return [];
          const words = teaserFor(post, module, index);
          return [{ channelId, text: words, gaps: [], newLinks: [] }];
        }),
      })),
    checkText: (post, asking) =>
      text(asking, "check", () => ({ remarks: remarksOn(post.text) })),
    writeImagePrompt: (post, asking) =>
      text(asking, "prompt", () => ({ prompt: promptFor(post) })),

    aiChoices: () =>
      answer(memory, async () => {
        assertMayUse("text");
        await think(2);
        return {
          ...{ text: choice("text"), image: choice("image") },
          video: choice("video"),
        };
      }),
    priceImages: (wish) =>
      answer(memory, () => {
        assertMayUse("image");
        return imagesPrice(wish);
      }),
    makeImages: (order, asking) =>
      paid(asking, "images", async () => {
        assertMayUse("image");
        const { maxUsd, usualUsd } = imagesPrice(order);
        assertAccepted(maxUsd, order.acceptedMaxUsd, "These images");
        assertAffordable(maxUsd);
        server.pay(usualUsd ?? maxUsd);
        const rule =
          order.channelId === undefined
            ? undefined
            : memory.moduleOf(order.channelId)?.content.image;
        const shape = order.shape ?? shapeFor(rule);
        const images = Array.from({ length: order.count }, () => {
          const { file, ...size } = drawing(server.drawn++, shape);
          return keep(file, { mimeType: "image/png", ...size });
        });
        await think(IMAGE_WAITS);
        return { images, problem: null, notes: [] };
      }),

    priceVideo: (wish) =>
      answer(memory, () => {
        assertMayUse("video");
        return videoPrice(wish);
      }),
    async makeVideo(order, asking) {
      const me = memory.me().id;
      const running = server.videos.find(
        ({ by, shown }) => by === me && shown.state === "RUNNING",
      );
      const isAgain = server.asked.has(nameOf(asking.request));
      if (running && !isAgain) {
        await memory.wait();
        const message =
          "A video of yours is still being made for this publication. Wait until it is done, then start the next one.";
        const { postId } = running.shown;
        return { ok: false, error: { code: "BUSY", message, postId } };
      }
      return paid(asking, "video", async () => {
        assertMayUse("video");
        memory.post(order.postId);
        const { maxUsd } = videoPrice(order);
        assertAccepted(maxUsd, order.acceptedMaxUsd, "This video");
        assertAffordable(maxUsd);
        const shown: AiVideo = {
          ...{ id: generateId(), postId: order.postId, state: "RUNNING" },
          ...{ message: null, file: null, createdAt: memory.iso() },
        };
        server.videos.unshift({
          ...{ by: me, startedAt: memory.now(), maxUsd, shown },
        });
        await think(2);
        return shown;
      });
    },
    videosOf: (postId) =>
      answer(memory, async () => {
        assertMayUse("video");
        await lookAtVideos();
        const { id } = memory.me();
        return server.videos
          .filter(({ by, shown }) => by === id && shown.postId === postId)
          .map(({ shown }) => shown);
      }),

    loadMade: (file) =>
      answer(memory, () => URL.createObjectURL(ownFile(file))),
    addMade: (postId, made, alt, seenReviews) =>
      answer(memory, () => {
        ownFile(made);
        const { ref, mimeType, bytes, width, height } = made;
        const isVideo = mimeType.startsWith("video/");
        const kind = isVideo ? ("VIDEO" as const) : ("IMAGE" as const);
        const size = isVideo ? { width: 640, height: 360, seconds: 5 } : {};
        const mediaId = generateId();
        const media = {
          ...{ id: mediaId, ref },
          ...{ kind, mimeType, bytes, alt },
          ...{ width, height, ...size, aiGenerated: true },
        } as const;
        const done = revisedIn(memory)(
          postId,
          ({ by, at }) => Post.actions.addMedia({ ...media, by, at }),
          seenReviews,
        );
        return { mediaId, ...done };
      }),

    keptAnswer: (request) =>
      answer(memory, async () => {
        const asked = server.asked.get(nameOf(request));
        if (!asked) return { is: "gone" };
        if (!asked.isOver) return { is: "running" };
        const given = await asked.answering;
        if (!given.ok) return { is: "failed", why: given.error };
        const { kind } = asked;
        const answers = kind === null ? {} : { [kind]: given.value };
        return { is: "there", answers };
      }),
  };
}
