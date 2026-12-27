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
import { createTurns, type InTurn } from "./turns.js";

type PostState = GlobalStateOf<typeof Post>;
type PublicationState = GlobalStateOf<typeof Publication>;

/** An image that a post shows from another server. */
export type Outside = Pick<ImageRow, "address" | "shown">;

/** What the images of a post are asked of. */
type Images = Pick<
  Ledger,
  "imagesOf" | "wantImages" | "noteUse" | "changeImage"
>;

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
  const isFull = () => found.size >= MOST_OUTSIDE_IMAGES;
  for (const place of state.destinations) {
    const module = moduleOf(place.channelId);
    if (!module || !channelIds.includes(place.channelId)) continue;
    // The checks before a review refuse other addresses, and more of them.
    const images = imagesFrom(state, place, module).filter(({ src }) =>
      /^https:/i.test(src),
    );
    for (const { src, shown } of images) {
      if (isFull()) break;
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
  const places = placesInReview(state);
  const images = outsideImages(state, publication, places);
  await ledger.wantImages(postId, images);
  if (places.length > 0) await noteUse(ledger, postId, state);
  return images.length > 0;
}

/** The addresses of all images in all texts of a post, for whatever place. */
export function addressesIn({ body, destinations }: PostState): Set<string> {
  const texts = [body, ...destinations.map(({ text }) => text ?? "")];
  return new Set(texts.flatMap((text) => imagesIn(text).map(({ src }) => src)));
}

/**
 * Notes which images are in no text of the post any more. They don't count for
 * its limit, so what was too much can fit now.
 */
async function noteUse(
  ledger: Images,
  postId: string,
  state: PostState,
): Promise<void> {
  const rows = await ledger.imagesOf(postId);
  const used = addressesIn(state);
  const isUsed = ({ address }: ImageRow) => used.has(address);
  const isChanged = rows.some(
    (row) => (row.unused_since === null) !== isUsed(row),
  );
  if (!isChanged) return;
  await ledger.noteUse(
    postId,
    rows.filter(isUsed).map(({ key }) => key),
  );
  const again = {
    ...{ state: "wanted" as const, problem: null, tries: 0 },
    next_at: new Date().toISOString(),
  };
  for (const row of rows) {
    if (row.state === "failed" && row.problem === TOO_MUCH && isUsed(row)) {
      await ledger.changeImage(row, again);
    }
  }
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
 * that was there by then, so that nobody can have seen it, or more of them than
 * a post can have. They are counted here once more, because one can have been
 * put back that was copied while others weren't in the text.
 */
export async function missingImages(
  ledger: Pick<Ledger, "imagesOf" | "filesOf">,
  postId: string,
  images: readonly Outside[],
  approvedAt: string,
  /** Those of all the post's places, if only some are approved. */
  ofPost: readonly Outside[] = images,
): Promise<string[]> {
  if (images.length === 0) return [];
  const rows = await ledger.imagesOf(postId);
  const rowOf = ({ address }: Outside) => {
    const key = keyOf(address);
    return rows.find((row) => row.key === key);
  };
  const missing = images.flatMap((image) => {
    const row = rowOf(image);
    return isSeen(row, approvedAt) ? [] : [whyMissing(image, row)];
  });
  if (missing.length > 0) return missing;
  const shown = [...ofPost, ...images].map(rowOf);
  const bytes = bytesOf(shown, await ledger.filesOf(postId));
  return bytes > MOST_BYTES ? [TOO_MUCH] : [];
}

/** How large these copies are together, each counted once. */
function bytesOf(
  rows: readonly (ImageRow | undefined)[],
  files: Awaited<ReturnType<Ledger["filesOf"]>>,
): number {
  const names = new Set(
    rows.map((row) => (row?.state === "copied" ? row.name : null)),
  );
  return files
    .filter(({ name }) => names.has(name))
    .reduce((sum, { bytes }) => sum + bytes, 0);
}

/** Whether there was a copy that people could look at by then. */
export const isSeen = (
  row: Pick<ImageRow, "state" | "at"> | undefined,
  approvedAt: string,
): boolean =>
  row?.state === "copied" && Date.parse(row.at) <= Date.parse(approvedAt);

/** The image is there, and the database isn't. Fetching it again is no help. */
class NotKept extends Error {
  override name = "NotKept";
}

// ── copying ───────────────────────────────────────────────────────────────

const MEGABYTE = 1024 * 1024;
/** All copies that a post shows, together. */
export const MOST_BYTES = 60 * MEGABYTE;
export const TOO_MUCH =
  "The images of this post have more than 60 MB together, and Masthead copies up to 60 MB for each post. Take some out, or use smaller ones.";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
/** Between the first tries. */
const SOON = [SECOND, 4 * SECOND];
/** After those, for a server that is down. Then a person has to want it. */
const LATER = [MINUTE / 2, 2 * MINUTE, 10 * MINUTE, 30 * MINUTE];
/** So many of a post at once. */
const TOGETHER = 4;
/**
 * So many of all posts at once. Each can take 8 MB, and somewhat more for a
 * moment while it is written down.
 */
export const MOST_AT_ONCE = 6;
/** What a crash or a database that was down has left is looked for so often. */
const SWEEP = MINUTE;

export interface CopierParts {
  ledger: Pick<
    Ledger,
    | "imagesOf"
    | "filesOf"
    | "postsWantingImages"
    | "changeImage"
    | "addFile"
    | "dropFile"
  >;
  fetchImage: (address: string) => ReturnType<typeof fetchImage>;
  sleep: (ms: number) => Promise<void>;
  /** Shared by everything that copies on this Switchboard. */
  inTurn?: InTurn;
}

export type Copier = ReturnType<typeof createCopier>;

export function createCopier({
  ledger,
  fetchImage,
  sleep,
  inTurn = createTurns(MOST_AT_ONCE),
}: CopierParts) {
  /** The posts that are worked on, and whether something new has come. */
  const working = new Map<string, { task: Promise<void>; hasNews: boolean }>();
  const timers = new Map<string, NodeJS.Timeout>();
  let sweeper: NodeJS.Timeout | undefined;
  let isStopped = false;

  /**
   * Fetches the image and keeps it, or says why it can't be had. A failure that
   * passes is tried again. It is its turn for as long as the image is in memory,
   * and the time limit of a fetch begins only then.
   */
  async function had(
    row: ImageRow,
  ): Promise<{ problem: string; isOver: boolean } | undefined> {
    for (let turn = 0; ; turn++) {
      try {
        const problem = await inTurn(row.post_id, async () => {
          if (isStopped) return undefined;
          return keep(row, await fetchImage(row.address));
        });
        return problem === undefined ? undefined : { problem, isOver: true };
      } catch (error) {
        if (error instanceof NotKept) throw error.cause;
        const isOver = isForGood(error);
        if (isOver || turn === SOON.length) {
          if (!isOver) logFailure("An image couldn't be copied yet", error);
          return { problem: whyNot(error), isOver };
        }
        await sleep(SOON[turn]);
      }
    }
  }

  /** The copies of a post are kept one after another, for their limit. */
  const keeping = new Map<string, Promise<unknown>>();
  function keep(row: ImageRow, file: Fetched): Promise<string | undefined> {
    const { post_id } = row;
    const before = keeping.get(post_id) ?? Promise.resolve();
    const task = before.then(() => keepNow(row, file));
    const over = task.catch(() => {});
    keeping.set(post_id, over);
    void over.then(() => {
      if (keeping.get(post_id) === over) keeping.delete(post_id);
    });
    return task.catch((error: unknown) => {
      throw new NotKept("The copy couldn't be kept", { cause: error });
    });
  }

  /** Keeps a copy, or says why the post can't have it as well. */
  async function keepNow(
    row: ImageRow,
    file: Fetched,
  ): Promise<string | undefined> {
    const { post_id, address } = row;
    const [rows, files] = await Promise.all([
      ledger.imagesOf(post_id),
      ledger.filesOf(post_id),
    ]);
    const used = rows.filter((one) => one.unused_since === null);
    const bytes = bytesOf(used, files);
    if (bytes + file.bytes > MOST_BYTES) return TOO_MUCH;
    const source = `src:${address}`;
    const now = () => new Date().toISOString();
    await ledger.addFile({ ...file, post_id, source, at: now() });
    const copied = await ledger.changeImage(row, {
      ...{ state: "copied", name: file.name, problem: null },
      // Nobody can have looked at it before.
      at: now(),
    });
    // Another process was faster, and that copy stays.
    if (!copied) await ledger.dropFile(file.name);
    return undefined;
  }

  async function copyOne(row: ImageRow): Promise<void> {
    const { tries } = row;
    const failure = await had(row);
    if (!failure) return;
    const { problem, isOver } = failure;
    const next = new Date(Date.now() + (LATER[tries] ?? 0)).toISOString();
    await ledger.changeImage(row, {
      ...{ problem, tries: tries + 1 },
      ...(isOver || tries >= LATER.length
        ? { state: "failed", at: new Date().toISOString() }
        : { next_at: next }),
    });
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
