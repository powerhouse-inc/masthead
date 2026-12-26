/** Tells the others which post somebody has open. Nothing depends on it. */
import type { Api } from "./api.js";
import { LOOK_AT } from "./queries.js";

/** The server forgets it after half a minute. */
const AGAIN = 10_000;

export function createPresence(
  { call, driveId }: Pick<Api, "call" | "driveId">,
  isThere: () => boolean,
) {
  /** Each tab counts by itself. */
  const page = crypto.randomUUID();
  let open: { postId: string; isWriting: boolean } | null = null;
  let timer: ReturnType<typeof setInterval> | undefined;
  /** One after the other, or an older one could come last. */
  let last: Promise<unknown> = Promise.resolve();

  function tell() {
    if (!isThere()) return;
    last = last.then(() => {
      const { postId = null, isWriting = false } = open ?? {};
      const variables = { driveId, postId, isWriting, page };
      return call(LOOK_AT, variables, { limit: 5000 }).catch(() => undefined);
    });
  }

  return {
    lookAt: (postId: string | null, isWriting = false): void => {
      const isSame =
        (open?.postId ?? null) === postId &&
        (open?.isWriting ?? false) === isWriting;
      if (isSame) return;
      open = postId === null ? null : { postId, isWriting };
      clearInterval(timer);
      if (open) timer = setInterval(tell, AGAIN);
      tell();
    },
    /** Ends it without a word: the server forgets it soon. */
    stop() {
      clearInterval(timer);
      open = null;
    },
  };
}
