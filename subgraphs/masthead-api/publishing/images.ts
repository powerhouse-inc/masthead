/**
 * Images from other servers. Whoever runs such a server can show another one at
 * any time, so Masthead copies each as soon as a post is in review: people
 * approve the copy, and the copy goes out. There is one for each post and
 * address, and nothing ever replaces it.
 */
import type { GlobalStateOf } from "document-model";
import { textAndMedia } from "../../../document-models/post/fingerprint.js";
import type { Post } from "../../../document-models/post/index.js";
import type { Publication } from "../../../document-models/publication/index.js";
import type { IntegrationModule } from "../../../integrations/types.js";
import { MOST_OUTSIDE_IMAGES } from "../../../lib/compose.js";
import { imagesIn, type Image } from "../../../lib/markdown.js";
import { modulesOf } from "../../../lib/publication.js";
import { logFailure } from "../errors.js";
import { isForGood, whyNot, type Fetched, type fetchImage } from "./files.js";
import { keyOf, type ImageRow, type Ledger } from "./ledger.js";

type PostState = GlobalStateOf<typeof Post>;
type PublicationState = GlobalStateOf<typeof Publication>;

/** An image that a post shows from another server. */
export type Outside = Pick<ImageRow, "address" | "shown">;

/** What the images of a post are asked of. */
type Images = Pick<Ledger, "imagesOf" | "wantImages">;

// ── which ones ────────────────────────────────────────────────────────────

const REVIEWED = ["IN_REVIEW", "CHANGES_REQUESTED", "APPROVED"];

/** The images in a place's text that it shows. None if it gets no such text. */
export function imagesFrom(
  post: PostState,
  place: PostState["destinations"][number],
  { content }: IntegrationModule,
): Image[] {
  return content.shape === "article" && content.bodyImages !== "left-out"
    ? imagesIn(textAndMedia(post, place).text)
    : [];
}

/** The places of a post whose text people review, or have reviewed. */
export function placesInReview(state: PostState): string[] {
  if (REVIEWED.includes(state.status)) {
    return state.destinations.map(({ channelId }) => channelId);
  }
  // Once it is going out, only a changed place is reviewed.
  if (state.status !== "PUBLISHING") return [];
  return state.deliveries
    .filter(({ status }) => status === "NEEDS_APPROVAL")
    .map(({ channelId }) => channelId);
}

/** The images from other servers that these places would show, each once. */
export function outsideImages(
  state: PostState,
  publication: Pick<PublicationState, "channels">,
  channelIds: readonly string[],
): Outside[] {
  const moduleOf = modulesOf(publication);
  const found = new Map<string, Outside>();
  for (const place of state.destinations) {
    const module = moduleOf(place.channelId);
    if (!module || !channelIds.includes(place.channelId)) continue;
    // The checks before a review refuse other addresses, and more of them.
    const images = imagesFrom(state, place, module)
      .filter(({ src }) => /^https:/i.test(src))
      .slice(0, MOST_OUTSIDE_IMAGES);
    for (const { src, shown } of images) {
      found.set(src, { address: src, shown });
    }
  }
  return [...found.values()];
}

/** Notes what is to be copied for a review, and says whether there is any. */
export async function wantForReview(
  ledger: Images,
  postId: string,
  state: PostState,
  publication: Pick<PublicationState, "channels">,
): Promise<boolean> {
  const images = outsideImages(state, publication, placesInReview(state));
  await ledger.wantImages(postId, images);
  return images.length > 0;
}

// ── which one isn't there ─────────────────────────────────────────────────

/** Why nobody can approve an image as it is now. For people. */
function whyMissing({ shown }: Outside, row: ImageRow | undefined): string {
  if (row?.state === "failed") {
    return `The image ${shown} can't be copied. ${row.problem} Use another image, or have Masthead try it once more.`;
  }
  if (row?.state === "copied") {
    return `The image ${shown} was copied only now. Look at the copy, and approve it then.`;
  }
  return row?.problem
    ? `The image ${shown} isn't copied yet. ${row.problem} Masthead goes on trying.`
    : `The image ${shown} is still being copied. Try again in a moment.`;
}

/**
 * What stands in the way of an approval at `approvedAt`: images without a copy
 * that was there by then, so that nobody can have seen it.
 */
export async function missingImages(
  ledger: Pick<Ledger, "imagesOf">,
  postId: string,
  images: readonly Outside[],
  approvedAt: string,
): Promise<string[]> {
  if (images.length === 0) return [];
  const rows = await ledger.imagesOf(postId);
  return images.flatMap((image) => {
    const row = rows.find(({ key }) => key === keyOf(image.address));
    return isSeen(row, approvedAt) ? [] : [whyMissing(image, row)];
  });
}

/** Whether there was a copy that people could look at by then. */
export const isSeen = (
  row: Pick<ImageRow, "state" | "at"> | undefined,
  approvedAt: string,
): boolean =>
  row?.state === "copied" && Date.parse(row.at) <= Date.parse(approvedAt);

// ── copying ───────────────────────────────────────────────────────────────

const SECOND = 1000;
const MINUTE = 60 * SECOND;
/** Between the first tries. */
const SOON = [SECOND, 4 * SECOND];
/** After those, for a server that is down. Then a person has to want it. */
const LATER = [MINUTE / 2, 2 * MINUTE, 10 * MINUTE, 30 * MINUTE];
/** So many of a post at once. */
const TOGETHER = 4;
/** What a crash or a database that was down has left is looked for so often. */
const SWEEP = MINUTE;

export interface CopierParts {
  ledger: Pick<
    Ledger,
    "imagesOf" | "postsWantingImages" | "changeImage" | "addFile" | "dropFile"
  >;
  fetchImage: typeof fetchImage;
  sleep: (ms: number) => Promise<void>;
}

export type Copier = ReturnType<typeof createCopier>;

export function createCopier({ ledger, fetchImage, sleep }: CopierParts) {
  /** The posts that are worked on, and whether something new has come. */
  const working = new Map<string, { task: Promise<void>; hasNews: boolean }>();
  const timers = new Map<string, NodeJS.Timeout>();
  let sweeper: NodeJS.Timeout | undefined;
  let isStopped = false;

  /** The image, or why it can't be had. A failure that passes is tried again. */
  async function had({
    address,
  }: ImageRow): Promise<
    { file: Fetched } | { problem: string; isOver: boolean }
  > {
    for (let turn = 0; ; turn++) {
      try {
        return { file: await fetchImage(address) };
      } catch (error) {
        const isOver = isForGood(error);
        if (isOver || turn === SOON.length) {
          if (!isOver) logFailure("An image couldn't be copied yet", error);
          return { problem: whyNot(error), isOver };
        }
        await sleep(SOON[turn]);
      }
    }
  }

  async function copyOne(row: ImageRow): Promise<void> {
    const { post_id, address, tries } = row;
    const got = await had(row);
    const at = new Date().toISOString();
    if (!("file" in got)) {
      const { problem, isOver } = got;
      const next = new Date(Date.now() + (LATER[tries] ?? 0)).toISOString();
      await ledger.changeImage(row, {
        ...{ problem, tries: tries + 1 },
        ...(isOver || tries >= LATER.length
          ? { state: "failed", at }
          : { next_at: next }),
      });
      return;
    }
    const { file } = got;
    const source = `src:${address}`;
    await ledger.addFile({ ...file, post_id, source, at });
    const copied = await ledger.changeImage(row, {
      ...{ state: "copied", name: file.name, problem: null, at },
    });
    // Another process was faster, and that copy stays.
    if (!copied) await ledger.dropFile(file.name);
  }

  const isDue = ({ state, next_at }: ImageRow) =>
    state === "wanted" && Date.parse(next_at) <= Date.now();

  async function work(postId: string): Promise<void> {
    while (!isStopped) {
      const rows = await ledger.imagesOf(postId);
      const due = rows.filter(isDue).slice(0, TOGETHER);
      if (due.length > 0) {
        await Promise.all(due.map(copyOne));
        continue;
      }
      const later = rows
        .filter(({ state }) => state === "wanted")
        .map(({ next_at }) => Date.parse(next_at) - Date.now());
      if (later.length > 0) remind(postId, Math.min(...later));
      return;
    }
  }

  function remind(postId: string, ms: number): void {
    clearTimeout(timers.get(postId));
    const timer = setTimeout(
      () => {
        timers.delete(postId);
        void copy(postId);
      },
      Math.max(ms, 0) + 1,
    );
    timer.unref();
    timers.set(postId, timer);
  }

  /** Copies what the post still wants. Never fails, and needn't be waited for. */
  function copy(postId: string): Promise<void> {
    if (isStopped) return Promise.resolve();
    const busy = working.get(postId);
    if (busy) {
      busy.hasNews = true;
      return busy.task;
    }
    const mine = { task: Promise.resolve(), hasNews: false };
    const goesOn = () => mine.hasNews && !isStopped;
    working.set(postId, mine);
    mine.task = (async () => {
      try {
        do {
          mine.hasNews = false;
          await work(postId);
        } while (goesOn());
      } catch (error) {
        logFailure(`The images of post ${postId} are copied later`, error);
      } finally {
        working.delete(postId);
      }
    })();
    return mine.task;
  }

  /** Goes on with whatever a crash has left. */
  async function sweep(): Promise<void> {
    try {
      for (const id of await ledger.postsWantingImages()) void copy(id);
    } catch (error) {
      logFailure("The images that are still to be copied aren't known", error);
    }
  }

  return {
    copy,
    sweep,

    start(): void {
      if (sweeper || isStopped) return;
      sweeper = setInterval(() => void sweep(), SWEEP);
      sweeper.unref();
      void sweep();
    },

    stop(): void {
      isStopped = true;
      clearInterval(sweeper);
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    },

    /** Resolves once nothing is copied any more, for tests. */
    async idle(): Promise<void> {
      while (working.size > 0) {
        await Promise.all([...working.values()].map(({ task }) => task));
      }
    },
  };
}
