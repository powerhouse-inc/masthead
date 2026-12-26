/**
 * Forgets copies of other servers' images that nobody needs any more, so that
 * they don't fill the database for ever.
 *
 * A copy goes only if it is known to be Masthead's and unused: its post was read
 * just now and shows it in none of its texts, that has been so for 30 days, and
 * it was never sealed. That something can't be found is never a reason. A post
 * that can't be read keeps everything.
 */
import { logFailure } from "../errors.js";
import { withLock } from "../locks.js";
import { postLock, type PostDocument } from "../post-access.js";
import type { Copy } from "./copies.js";
import { addressesIn } from "./images.js";
import type { Ledger } from "./ledger.js";

const DAY = 24 * 60 * 60_000;
export const KEPT_UNUSED = 30 * DAY;
/** The start has other things to do first. */
const FIRST = 10 * 60_000;
const PAGE = 100;
/** Between two posts, so that nobody else waits for this. */
const PAUSE = 50;

export interface CleanerParts {
  ledger: Pick<
    Ledger,
    "imagesOf" | "noteUse" | "postsWithImages" | "everSealed" | "dropImage"
  >;
  readPost: (postId: string) => Promise<PostDocument | undefined>;
  sleep: (ms: number) => Promise<void>;
}

export type Cleaner = ReturnType<typeof createCleaner>;

export function createCleaner({ ledger, readPost, sleep }: CleanerParts) {
  let timer: NodeJS.Timeout | undefined;
  let isStopped = false;
  const goesOn = () => !isStopped;

  async function cleanPost(postId: string): Promise<void> {
    // The door takes it, too, so no text changes meanwhile.
    await withLock(postLock(postId), async () => {
      const post = await readPost(postId);
      if (!post) return;
      const used = addressesIn(post.state.global);
      const rows = await ledger.imagesOf(postId);
      const isUsed = ({ address }: { address: string }) => used.has(address);
      await ledger.noteUse(
        postId,
        rows.filter(isUsed).map(({ key }) => key),
      );
      const before = new Date(Date.now() - KEPT_UNUSED).toISOString();
      const old = rows.filter(
        (row) =>
          !isUsed(row) &&
          row.state === "copied" &&
          row.unused_since !== null &&
          row.unused_since < before,
      );
      if (old.length === 0) return;
      const sealed = new Set(
        (await ledger.everSealed(postId)).flatMap((copy) =>
          (JSON.parse(copy) as Copy).images.map(({ name }) => name),
        ),
      );
      for (const row of old) {
        if (!sealed.has(row.name)) await ledger.dropImage(row, before);
      }
    });
  }

  /** Looks at every post with a copy, once. */
  async function clean(): Promise<void> {
    let last = "";
    while (goesOn()) {
      const ids = await ledger.postsWithImages(last, PAGE);
      for (const id of ids) {
        if (!goesOn()) return;
        try {
          await cleanPost(id);
        } catch (error) {
          logFailure(`The images of post ${id} are looked at later`, error);
        }
        await sleep(PAUSE);
      }
      if (ids.length < PAGE) return;
      last = ids[ids.length - 1];
    }
  }

  function plan(wait: number): void {
    if (isStopped) return;
    timer = setTimeout(() => {
      clean()
        .catch((error: unknown) =>
          logFailure("Unused images are looked for tomorrow", error),
        )
        .finally(() => plan(DAY));
    }, wait);
    timer.unref();
  }

  return {
    clean,
    start: () => plan(FIRST),
    stop(): void {
      isStopped = true;
      clearTimeout(timer);
    },
  };
}
