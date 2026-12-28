/**
 * Files on their way into a post. Each is described first, then sent, and stays
 * in sight until it is there: a failure or a look at another screen loses
 * neither the file nor what was typed about it.
 */
import type { Ready, Refusal } from "../../lib/newsroom.js";
import type { Draft } from "./draft.js";

export interface Upload {
  id: number;
  file: File;
  /** For showing it before the server has it. */
  address: string;
  alt: string;
  isAi: boolean;
  /** It is to replace the cover. Where there is none, it becomes that anyway. */
  isCover: boolean;
  /** The place that it is for, or null for the post. */
  channelId: string | null;
  state: "asking" | "sending";
  /** From 0 to 1. */
  part: number;
  /** Why the last try failed. */
  why: Refusal | null;
}

export interface UploadsOptions {
  /** The draft that is open for the post now. */
  draft: () => Draft | null;
  actions: () => Ready["actions"] | null;
  addressOf?: (file: File) => string;
  forget?: (address: string) => void;
}

export type Uploads = ReturnType<typeof createUploads>;

let count = 0;

/** A file that is in the post. */
export interface Added {
  mediaId: string;
  /** Why it isn't the cover, or not at the place that it was meant for. */
  unused: Refusal | null;
}

/** Uses a file that is in the post where it was asked for. */
export async function putToUse(
  now: Draft,
  act: Ready["actions"],
  mediaId: string,
  { channelId, isCover }: Pick<Upload, "channelId" | "isCover">,
  /** The one that the person knew of when they sent it. */
  approval: string | null,
): Promise<Refusal | null> {
  const { postId } = now;
  const answer =
    channelId !== null
      ? await now.change(
          (on) => act.editDestination(postId, channelId, { mediaId }, on),
          { approval },
        )
      : isCover || now.view().post.state.coverId == null
        ? await now.change(
            ({ seenReviews }) => act.setCover(postId, mediaId, seenReviews),
            { approval },
          )
        : null;
  return answer?.ok === false ? answer.error : null;
}

export function createUploads({
  draft,
  actions,
  addressOf = (file) => URL.createObjectURL(file),
  forget = (address) => URL.revokeObjectURL(address),
}: UploadsOptions) {
  let all: readonly Upload[] = [];
  const stops = new Map<number, AbortController>();
  const running = new Set<Promise<unknown>>();
  const listeners = new Set<() => void>();
  const set = (next: readonly Upload[]) => {
    all = next;
    for (const listener of listeners) listener();
  };
  const change = (id: number, more: Partial<Upload>) =>
    set(all.map((one) => (one.id === id ? { ...one, ...more } : one)));
  const drop = (id: number) => {
    const one = all.find((candidate) => candidate.id === id);
    if (one) forget(one.address);
    set(all.filter((candidate) => candidate.id !== id));
  };

  async function send(id: number): Promise<Added | null> {
    const one = all.find((candidate) => candidate.id === id);
    const now = draft();
    const act = actions();
    if (!one || one.state === "sending" || !now || !act) return null;
    const stop = new AbortController();
    stops.set(id, stop);
    change(id, { state: "sending", part: 0, why: null });
    const about = { alt: one.alt.trim(), aiGenerated: one.isAi };
    /** What one knew of when it was sent. It can be minutes ago in the end. */
    const approval = now.approval();
    const answer = await now.upload((seenReviews) =>
      act.addMedia(now.postId, one.file, about, {
        signal: stop.signal,
        onProgress: (part) => change(id, { part }),
        seenReviews,
      }),
    );
    stops.delete(id);
    if (!answer.ok) {
      const isStopped = answer.error.code === "CANCELLED";
      change(id, { state: "asking", why: isStopped ? null : answer.error });
      return null;
    }
    const { mediaId } = answer.value;
    // What was typed about it on its way comes after it.
    const last = all.find((candidate) => candidate.id === id);
    const alt = last?.alt.trim() ?? about.alt;
    drop(id);
    // Somebody may have described it already, since it is in the post by now.
    if (alt !== about.alt) draft()?.write(`alt:${mediaId}`, alt, about.alt);
    const then = draft();
    const doing = actions();
    if (!then || !doing) return { mediaId, unused: null };
    const unused = await putToUse(
      ...([then, doing, mediaId, last ?? one, approval] as const),
    );
    return { mediaId, unused };
  }

  return {
    view: () => all,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    add: (files: readonly File[], channelId: string | null) =>
      set([
        ...all,
        ...files.map((file): Upload => ({
          id: ++count,
          file,
          address: addressOf(file),
          alt: "",
          isAi: false,
          isCover: false,
          channelId,
          state: "asking",
          part: 0,
          why: null,
        })),
      ]),
    describe: (
      id: number,
      more: Pick<Partial<Upload>, "alt" | "isAi" | "isCover">,
    ) => change(id, more),
    /** Ends in null if it isn't in the post. */
    send: (id: number): Promise<Added | null> => {
      const sending = send(id);
      running.add(sending);
      void sending.finally(() => running.delete(sending));
      return sending;
    },
    /** Once nothing is on its way any more. */
    idle: () => Promise.all(running),
    /** Stops it, or takes it away if it wasn't on its way. */
    cancel: (id: number) => {
      const stop = stops.get(id);
      if (stop) stop.abort();
      else drop(id);
    },
    isBusy: () => all.some(({ state }) => state === "sending"),
  };
}
