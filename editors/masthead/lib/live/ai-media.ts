/** Images and videos by the AI: their price, the order, and into the post. */
import { generateId } from "document-model";
import { Post } from "../../../../document-models/post/index.js";
import type {
  AiChoice,
  AiPrice,
  AiQuestions,
  AiVideo,
  Answering,
  MadeFile,
} from "../newsroom.js";
import { createPaying, LISTS } from "./ai-writing.js";
import type { FilePart, Files } from "./files.js";
import * as queries from "./queries.js";
import type { Work } from "./work.js";
import { createMay, LATER } from "./writing.js";

/** Four images at once, each of up to three minutes, and then their storing. */
const DRAWING = 240_000;
/** Until a video is on its way, which it stays without anybody waiting. */
const BEGINNING = 120_000;
/** For one part of a file, of up to 8 MB. */
const LOADING = 120_000;

interface Planned extends Omit<AiPrice, "notes"> {
  note: string;
  keyNote: string | null;
}
interface Offered {
  privacy: string | null;
  providerMayKeep: boolean | null;
  problem: string | null;
  aspectRatios: string[] | null;
  resolutions: string[] | null;
  seconds: number[] | null;
  audioChoice: boolean | null;
  takesImage: boolean | null;
}

const priceOf = ({ note, keyNote, ...price }: Planned): AiPrice => ({
  ...price,
  notes: keyNote === null ? [note] : [note, keyNote],
});
const choiceOf = (model: Offered | null): AiChoice | null =>
  model && {
    privacy: model.privacy ?? "",
    // As long as nobody knows, it may.
    mayKeep: model.providerMayKeep ?? true,
    problem: model.problem,
    shapes: model.aspectRatios ?? [],
    resolutions: model.resolutions ?? [],
    seconds: model.seconds ?? [],
    audioChoice: model.audioChoice ?? false,
    takesImage: model.takesImage ?? false,
  };

type MediaQuestions = Pick<
  AiQuestions,
  | "aiChoices"
  | "priceImages"
  | "makeImages"
  | "priceVideo"
  | "makeVideo"
  | "videosOf"
  | "loadMade"
  | "addMade"
>;

export function mediaQuestions(work: Work, files: Files): MediaQuestions {
  const { call, run, send } = work;
  const pay = createPaying(work);
  const assertMay = createMay(work);
  const who = { by: { id: work.address }, at: LATER };

  const price = (query: string, wish: object): Answering<AiPrice> =>
    run(async (until) =>
      priceOf(await call<Planned>(until, query, wish, { limit: LISTS })),
    );
  const load = ({ ref }: MadeFile, until: number) =>
    files.made(ref, (offset) => {
      const part = { ref, offset };
      const about = { limit: LOADING };
      return call<FilePart>(until, queries.AI_FILE, part, about);
    });

  return {
    aiChoices: () =>
      run(async (until) => {
        const about = { limit: LISTS };
        const { text, image, video } = await call<
          Record<"text" | "image" | "video", Offered | null>
        >(until, queries.AI_CHOICES, {}, about);
        return {
          ...{ text: choiceOf(text), image: choiceOf(image) },
          video: choiceOf(video),
        };
      }),
    priceImages: (wish) => price(queries.AI_PRICE_IMAGES, wish),
    makeImages: ({ from, ...order }, asking) =>
      pay(asking, queries.AI_IMAGES, DRAWING, () => ({
        ...order,
        ...(from && { fromRef: from.ref, fromPostId: from.postId }),
      })),
    priceVideo: (wish) => price(queries.AI_PRICE_VIDEO, wish),
    makeVideo: (order, asking) =>
      pay(asking, queries.AI_VIDEO, BEGINNING, () => order),
    videosOf: (postId) =>
      run((until) => call<AiVideo[]>(until, queries.AI_VIDEOS, { postId })),

    loadMade: (file) => run(async (until) => (await load(file, until)).address),
    addMade(postId, made, alt, seenReviews) {
      const named = { seenReviews };
      return run(
        async (until) => {
          assertMay(work.post(postId), "editPost");
          const kind = made.mimeType.startsWith("video/") ? "VIDEO" : "IMAGE";
          const { width, height } = made;
          const size =
            kind === "IMAGE" && width && height
              ? { width, height }
              : await files.measured((await load(made, until)).file, kind);
          const id = generateId();
          const { ref, mimeType, bytes } = made;
          const step = Post.actions.addMedia({
            ...{ id, ref, kind, mimeType, bytes, ...size, alt },
            ...{ aiGenerated: true, ...who },
          });
          const { madeOn, contentRevision } = await send(
            // Loading a video can take long. Its minute begins only now.
            ...([work.now() + work.patience, postId, [step], named] as const),
          );
          return { mediaId: id, madeOn, contentRevision };
        },
        { postId, named },
      );
    },
  };
}
