/** What a person can do with the AI, and what it costs. Part of `Actions`. */
import type { Answering, Revised } from "./actions.js";
import type {
  AiCheck,
  AiChoices,
  AiDraft,
  AiIdeas,
  AiImages,
  AiPrice,
  AiPrompt,
  AiRewrite,
  AiTeasers,
  AiVideo,
  Asking,
  IdeasWish,
  ImagesOrder,
  ImagesWish,
  Kept,
  MadeFile,
  PostText,
  RewriteWish,
  TeasersWish,
  VideoOrder,
  VideoWish,
} from "./ai-types.js";

export type * from "./ai-types.js";

export type AiKind = "text" | "image" | "video";

export interface AiModel {
  /** As OpenRouter calls it, such as `vendor/name-1.2`. */
  id: string;
  name: string;
  /** The most that it can cost, and for what, such as `one image`. */
  maxUsd: number;
  priceFor: string;
  /** Whether a provider of it may keep requests for a while. */
  mayKeep: boolean;
  /** What that means, for people. */
  privacy: string;
}

export interface AiOffer {
  /** Those that keep nothing come first. */
  models: readonly AiModel[];
  /** The one that is used unless the publication chooses another. */
  usualId: string;
}

/** A failed video that counts at its highest price: nobody says what it cost. */
export interface FailedVideo {
  /** For `correctVideo`. */
  id: string;
  postId: string;
  countedUsd: number;
  /** What an admin says that it cost. It counts instead. */
  correctedUsd: number | null;
  createdAt: string;
}

export interface AiSpending {
  /** The calendar month in UTC, such as 2026-12. */
  month: string;
  usedUsd: number;
  /** What is still running, at its highest price. */
  reservedUsd: number;
  limitUsd: number;
  /** Nothing more starts on the Switchboard's key this month, for nobody. */
  serverLimitReached: boolean;
  /** This month's, the newest first. */
  failedVideos: readonly FailedVideo[];
}

/** The model that a publication uses for something. */
export interface AiUse {
  model: string;
  mayKeep: boolean;
  privacy: string;
  /** Why it can't be used now, and what to do. */
  problem: string | null;
}

/** Whose key the AI runs on, and what is in the way. */
export interface AiState {
  /** Null if there is none, and then there is no AI. */
  key: "SWITCHBOARD" | "PUBLICATION" | null;
  /** What to do so that there is AI. Null if there is. */
  missing: string | null;
  /** Why the publication can't keep a key of its own. Null if it can. */
  ownKeyMissing: string | null;
  /** For everybody: those kinds that they may use. */
  uses: Partial<Record<AiKind, AiUse>>;
  /**
   * How many videos that are being made can't be fetched any more after saving
   * another key, or after removing the own one. Null for all but admins.
   */
  videosLostOnNewKey: number | null;
  videosLostOnKeyRemoval: number | null;
}

/**
 * All of it is a suggestion: nothing here changes a post, but for `addMade`,
 * which is an ordinary change by the person.
 *
 * Whatever costs money takes an `Asking`, and is paid once for its `request`:
 * - No answer after some minutes ends in `UNHEARD`. The same call again, word
 *   for word, ends in the answer that got lost.
 * - `CANCELLED` comes as soon as the person has given up.
 * - Every other no is about this request for good, so another try needs another.
 * `mayRepeat` in `asking.ts` tells them apart.
 */
export interface AiQuestions {
  /** Titles that the publication hasn't had yet, each with a brief. */
  findIdeas(wish: IdeasWish, asking: Asking): Answering<AiIdeas>;
  writeDraft(brief: string, asking: Asking): Answering<AiDraft>;
  rewrite(wish: RewriteWish, asking: Asking): Answering<AiRewrite>;
  /** One for each channel, within its limit. */
  writeTeasers(wish: TeasersWish, asking: Asking): Answering<AiTeasers>;
  checkText(post: PostText, asking: Asking): Answering<AiCheck>;
  /** Words for an image, from the post. Paid like a text. */
  writeImagePrompt(post: PostText, asking: Asking): Answering<AiPrompt>;

  /**
   * What the models can be asked for. It may ask the service, so call it only
   * once somebody does something with the AI, and not when a page opens.
   */
  aiChoices(): Answering<AiChoices>;
  /** Costs nothing. The same goes for `priceVideo`. */
  priceImages(wish: ImagesWish & { withImage: boolean }): Answering<AiPrice>;
  makeImages(order: ImagesOrder, asking: Asking): Answering<AiImages>;

  /** For editors and admins, as all that is about videos. */
  priceVideo(wish: VideoWish & { withImage: boolean }): Answering<AiPrice>;
  /**
   * Ends once it has begun. While one is being made, the next one is refused,
   * and `postId` of the refusal says where that one is.
   */
  makeVideo(order: VideoOrder, asking: Asking): Answering<AiVideo>;
  /** One's own videos for a post, the newest first. Asks nobody outside. */
  videosOf(postId: string): Answering<readonly AiVideo[]>;

  /** An address that an `<img>` or a `<video>` can show, for who asked for it. */
  loadMade(file: MadeFile): Answering<string>;
  /** Puts it into the post, marked as made with AI. As `addMedia`. */
  addMade(
    postId: string,
    file: MadeFile,
    alt: string,
    seenReviews?: number,
  ): Answering<Revised & { mediaId: string }>;

  /** For a page that was closed before the answer came. Costs nothing. */
  keptAnswer(request: string): Answering<Kept>;
}

export interface AiActions extends AiQuestions {
  /** For admins. */
  aiModels(kind: AiKind): Answering<AiOffer>;
  /** For admins. */
  aiSpending(): Answering<AiSpending>;
  /** For admins. What a failed video really cost. Again, if it was a slip. */
  correctVideo(id: string, costUsd: number): Answering<AiSpending>;
  /**
   * For admins. Tries the key without any cost and keeps it encrypted. It never
   * comes back out of the server.
   */
  saveAiKey(key: string): Answering;
  /** For admins. After it, the Switchboard's key is used, if it has one. */
  removeAiKey(): Answering;
}
