/** What a person can do with the AI, and what it costs. Part of `Actions`. */
import type { Answering, SlotChoice } from "./actions.js";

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

export interface AiActions {
  /** Titles that fit the publication and that it hasn't had yet. */
  findIdeas(slot: SlotChoice): Answering<readonly string[]>;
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
