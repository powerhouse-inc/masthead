/**
 * Files of posts: up to the Switchboard, before a post is told of them, and back
 * from there. See "Files" in `docs/page-api.md`.
 */
import type { PageCopy, PagePost } from "../../../../lib/page-copy.js";
import type { UploadOptions } from "../newsroom.js";
import type { Api } from "./api.js";
import { Cancelled, NoAnswer, NotLetIn, Refused } from "./errors.js";
import type { Watch } from "./watch.js";

type Media = PagePost["state"]["media"][number];
/** What a post is told of a file, but for its id and its description. */
export type Facts = Pick<Media, "ref" | "kind" | "mimeType" | "bytes"> &
  Partial<Pick<Media, "width" | "height" | "seconds">>;

/** Sends bytes, and says how far it is. Nothing else in a browser can. */
export type Put = (
  url: string,
  headers: Readonly<Record<string, string>>,
  file: Blob,
  onProgress: (part: number) => void,
  signal: AbortSignal,
) => Promise<{ status: number }>;

export interface FilesOptions {
  api: Pick<Api, "base" | "headers" | "request">;
  watch: Pick<Watch, "copy" | "lost" | "fresh">;
  now: () => number;
  put: Put;
  /** How big it is on a screen, and how long it takes. */
  measure: (
    file: File,
    kind: Media["kind"],
  ) => Promise<Partial<Pick<Media, "width" | "height" | "seconds">>>;
}

export type Files = ReturnType<typeof createFiles>;

/** So long nothing may move before it counts as broken off. */
const STILL = 60_000;
/** For a whole file on its way back. */
const LOAD = 120_000;
/** Right after it was added, a file can be missing for a moment. */
const LOOKS = 6;
const LOOK_AGAIN = 700;
const TRIES = 3;

const REFERENCE = /^attachment:\/\/v\d+:([a-f0-9]{64})$/i;

const hashOf = async (file: Blob): Promise<string> => {
  const bytes = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return [...new Uint8Array(bytes)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
};

/** As the Switchboard takes it: short, and in one line. */
const nameOf = ({ name }: File): string =>
  // oxlint-disable-next-line no-control-regex
  name.replace(/[\u0000-\u001f\u007f]/g, " ").slice(-200) || "file";
const extensionOf = (name: string): string | null =>
  /\.([a-z0-9]{1,10})$/i.exec(name)?.[1] ?? null;

const tooLarge = () =>
  new Refused(
    "This file is too large for the Switchboard. Choose a smaller one.",
    "INVALID",
  );

const bytesOf = (base64: string) =>
  Uint8Array.from(atob(base64), (one) => one.charCodeAt(0));

/** A part of a file, as the API gives it. */
export interface FilePart {
  mimeType: string;
  /** In base64. */
  data: string;
  /** Where the next part begins. */
  next: number | null;
}

interface Reservation {
  reservationId?: string;
  /** Where the bytes go, if the Switchboard doesn't keep them itself. */
  uploadTarget?: {
    kind: string;
    url: string;
    headers: Record<string, string>;
  };
}

/** Where the bytes of a file are. */
interface Target {
  kind: string;
  url: string;
  headers: Record<string, string>;
}

export function createFiles(options: FilesOptions) {
  const { api, watch, put, measure, now } = options;
  /** What has gone up. A post may refuse it, and then it needn't go again. */
  const up = new WeakMap<File, Facts>();
  /** The addresses of what has come back, by its hash. */
  const loaded = new Map<string, Promise<string>>();
  const addresses: string[] = [];
  /** What the AI has made for this person. */
  const made = new Map<string, Promise<{ file: File; address: string }>>();
  /** The server gives a person only a few parts at once. */
  let lastMade: Promise<unknown> = Promise.resolve();

  function addressOf(file: Blob): string {
    const address = URL.createObjectURL(file);
    addresses.push(address);
    return address;
  }

  /** One try. */
  async function sendOnce(
    file: File,
    hash: string,
    { onProgress, signal }: UploadOptions,
  ): Promise<void> {
    const name = nameOf(file);
    const reserved = await api.request(
      "/attachments/reservations",
      {
        method: "POST",
        headers: {
          ...(await api.headers()),
          "content-type": "application/json",
        },
        body: JSON.stringify({
          ...{ mimeType: file.type, fileName: name },
          ...{ extension: extensionOf(name), clientHash: hash },
          sizeBytes: file.size,
        }),
      },
      20_000,
      async (response): Promise<Reservation | null> => {
        // The very same file is there already.
        if (response.status === 409) return null;
        assertTaken(response.status);
        return (await response.json()) as Reservation;
      },
    );
    if (!reserved) return;
    const { reservationId = "", uploadTarget: target } = reserved;
    const isElsewhere = target?.kind === "presigned-put";
    const stop = new AbortController();
    const abort = () => stop.abort();
    signal?.addEventListener("abort", abort);
    let timer = setTimeout(abort, STILL);
    try {
      const { status } = await put(
        isElsewhere
          ? target.url
          : `${api.base}/attachments/reservations/${encodeURIComponent(reservationId)}`,
        // A store of somebody else's never gets the person's token.
        isElsewhere
          ? target.headers
          : {
              ...(await api.headers()),
              "content-type": "application/octet-stream",
            },
        file,
        (part) => {
          clearTimeout(timer);
          timer = setTimeout(abort, STILL);
          // The answer is still to come.
          onProgress?.(Math.min(part, 0.99));
        },
        stop.signal,
      );
      assertTaken(status);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    }
  }

  function assertTaken(status: number) {
    if (status >= 200 && status < 300) return;
    if (status === 401) throw new NotLetIn("401");
    if (status === 413) throw tooLarge();
    if (status === 400 || status === 422) {
      const message =
        "The Switchboard doesn’t take this file. Save it again, or choose another one.";
      throw new Refused(message, "INVALID");
    }
    throw new NoAnswer("It didn't go up");
  }

  /** Where it is for the next few minutes, or null if it isn't there. */
  async function find(hash: string, postId: string): Promise<Target | null> {
    const path = `/attachments/${hash}/download-target?documentId=${encodeURIComponent(postId)}`;
    const headers = await api.headers();
    return api.request(path, { headers }, 20_000, async (response) => {
      if (response.status === 401) throw new NotLetIn("401");
      if (response.status !== 200) return null;
      return (await response.json()) as Target;
    });
  }

  async function load(hash: string, postId: string): Promise<string> {
    let target = await find(hash, postId);
    for (let looks = 1; !target; looks++) {
      if (looks === LOOKS) {
        const message = "This file couldn’t be loaded. Reload the page.";
        throw new Refused(message, "FAILED");
      }
      await new Promise((go) => setTimeout(go, LOOK_AGAIN));
      target = await find(hash, postId);
    }
    const { kind, url, headers } = target;
    const isElsewhere = kind === "presigned-get";
    // The Switchboard doesn't know of a path that it is behind.
    const at = isElsewhere ? url : `/attachments/${hash}${new URL(url).search}`;
    try {
      const file = await api.request(at, { headers }, LOAD, (response) => {
        if (response.status !== 200) throw new Error("It isn't there");
        return response.blob();
      });
      return addressOf(file);
    } catch (error) {
      // Some stores let a page show a file, but not read it.
      if (isElsewhere) return url;
      throw error;
    }
  }

  /** A post that has the file: it opens the way to it. */
  function whereIs(copy: PageCopy | null, ref: string): string | undefined {
    for (const { id, state, approved } of copy?.posts.values() ?? []) {
      const all = [...state.media, ...(approved?.media ?? [])];
      if (all.some((one) => one.ref === ref)) return id;
    }
    return undefined;
  }

  return {
    /** Ends once the Switchboard has the file, with what a post is told of it. */
    async upload(file: File, given: UploadOptions = {}): Promise<Facts> {
      const { onProgress, signal } = given;
      const known = up.get(file);
      if (known) {
        onProgress?.(1);
        return known;
      }
      const kind = /^(image|video)\//.exec(file.type)?.[1].toUpperCase() as
        | Media["kind"]
        | undefined;
      if (kind === undefined || file.size === 0) {
        const message =
          "This file is neither an image nor a video, or it is empty. Choose another one.";
        throw new Refused(message, "INVALID");
      }
      onProgress?.(0);
      const measured = await measure(file, kind).catch(() => {
        const message =
          "This file can’t be shown here, so it may be broken. Save it as another kind, such as JPEG or MP4, and try again.";
        throw new Refused(message, "INVALID");
      });
      const hash = await hashOf(file);
      for (let tries = 1; ; tries++) {
        if (signal?.aborted) throw new Cancelled("Stopped");
        try {
          await sendOnce(file, hash, given);
          break;
        } catch (error) {
          if (signal?.aborted) throw new Cancelled("Stopped");
          const passes = error instanceof NoAnswer || error instanceof NotLetIn;
          if (!passes || tries === TRIES) throw error;
          watch.lost();
          await watch.fresh(now() + STILL);
        }
      }
      const facts: Facts = {
        ref: `attachment://v1:${hash}`,
        ...{ kind, mimeType: file.type, bytes: file.size },
        ...measured,
      };
      up.set(file, facts);
      onProgress?.(1);
      return facts;
    },

    /** It is in a post now, so the next time it is asked for again. */
    isUsed: (file: File) => void up.delete(file),

    /** An address that an `<img>` or a `<video>` can show at once. */
    address(ref: string): Promise<string> {
      const hash = REFERENCE.exec(ref)?.[1];
      const before = hash && loaded.get(hash);
      if (before) return before;
      const postId = whereIs(watch.copy(), ref);
      if (!hash || !postId) {
        const message = "This file isn’t there any more. Reload the page.";
        return Promise.reject(new Refused(message, "FAILED"));
      }
      const loading = load(hash, postId);
      loaded.set(hash, loading);
      // Another try starts anew.
      loading.catch(() => loaded.delete(hash));
      return loading;
    },

    /** The same for what comes from the API itself, in base64. */
    copy(
      name: string,
      ask: (until: number) => Promise<{ mimeType: string; data: string }>,
    ): Promise<string> {
      const before = loaded.get(name);
      if (before) return before;
      const loading = ask(now() + STILL).then(({ mimeType: type, data }) => {
        return addressOf(new Blob([bytesOf(data)], { type }));
      });
      loaded.set(name, loading);
      loading.catch(() => loaded.delete(name));
      return loading;
    },

    /**
     * What the AI has made, and no post shows yet. It comes in parts, and one
     * file after the other.
     */
    made(
      ref: string,
      part: (offset: number) => Promise<FilePart>,
    ): Promise<{ file: File; address: string }> {
      const before = made.get(ref);
      if (before) return before;
      const loading = lastMade.then(async () => {
        const parts: Uint8Array<ArrayBuffer>[] = [];
        let type = "";
        for (let offset: number | null = 0; offset !== null;) {
          const { mimeType, data, next }: FilePart = await part(offset);
          parts.push(bytesOf(data));
          [type, offset] = [mimeType, next];
        }
        const file = new File(parts, "made", { type });
        return { file, address: addressOf(file) };
      });
      made.set(ref, loading);
      lastMade = loading.catch(() => made.delete(ref));
      return loading;
    },

    measured: measure,

    /** Keeps nothing of this person's in the browser. */
    forget() {
      made.clear();
      loaded.clear();
      for (const address of addresses.splice(0)) URL.revokeObjectURL(address);
    },
  };
}
