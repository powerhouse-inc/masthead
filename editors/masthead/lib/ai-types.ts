/** What the AI is asked and what it answers. Part of `Actions`. */
import type { Refusal, SlotChoice } from "./actions.js";
import type { AiKind } from "./ai-actions.js";

/** For one question to the AI, which costs money. */
export interface Asking {
  /**
   * 16 to 200 random characters that stand for this one question. Sent again
   * with the same ones and the same words, it ends in the first answer and costs
   * nothing more. See `mayRepeat` for when to take new ones.
   */
  request: string;
  /**
   * Aborted, it ends in `CANCELLED` at once. The server goes on, since what it
   * has asked for may be paid already, and keeps the answer for a day.
   */
  signal?: AbortSignal;
}

/** Beside everything that the AI writes. Text, and never more than that. */
export interface Written {
  /** Sentences for the person, such as that it searched the web. */
  notes: readonly string[];
}
/** What somebody has to look at before they take a text. */
export interface Checked {
  /** What it leaves open, such as `number of visitors`. */
  gaps: readonly string[];
  /** Addresses that nobody gave it. */
  newLinks: readonly string[];
}

export interface Idea {
  title: string;
  brief: string;
  newLinks: readonly string[];
}
export interface AiIdeas extends Written {
  ideas: readonly Idea[];
}
export interface AiDraft extends Written, Checked {
  title: string;
  /** Markdown. */
  text: string;
  excerpt: string;
  tags: readonly string[];
}
export interface AiRewrite extends Written, Checked {
  /** Takes the place of the selection, or of all. */
  text: string;
}
export interface AiTeaser extends Checked {
  channelId: string;
  text: string;
}
export interface AiTeasers extends Written {
  /** In the order of the channels. One may be missing. */
  teasers: readonly AiTeaser[];
}
export interface Remark {
  /** Word for word from the text. */
  quote: string;
  remark: string;
}
export interface AiCheck extends Written {
  remarks: readonly Remark[];
}
export interface AiPrompt extends Written {
  prompt: string;
}

/** A file that the AI has made. Only who asked for it can open it. */
export interface MadeFile {
  ref: `attachment://v${number}:${string}`;
  mimeType: string;
  bytes: number;
  width?: number | null;
  height?: number | null;
}
export interface AiImages extends Written {
  images: readonly MadeFile[];
  /** Why there are fewer than asked for. */
  problem: string | null;
}

export interface AiVideo {
  id: string;
  postId: string;
  /** `UNCLEAR` if nobody knows whether it was made. */
  state: "RUNNING" | "READY" | "FAILED" | "UNCLEAR";
  message: string | null;
  /** Of a `READY` one. */
  file: MadeFile | null;
  createdAt: string;
}

// ── what is asked ─────────────────────────────────────────────────────────

export interface IdeasWish {
  /** The slot that they are for, if any. */
  slot: SlotChoice | null;
  /** What they should be about, in somebody's own words. */
  theme?: string;
}
/** The post as it is on the screen, saved or not. */
export interface PostText {
  title: string;
  excerpt: string;
  text: string;
}
export interface RewriteWish {
  text: string;
  /** Only this part of it, or all. */
  selection: string | null;
  instruction: string;
}
export interface TeasersWish extends PostText {
  channelIds: readonly string[];
  /** Some places take a shorter text with an image. */
  withMedia: boolean;
}

/** What a file is to be like. A shape of its own, or the one a channel needs. */
interface MediaWish {
  shape?: string;
  channelId?: string;
  resolution?: string;
}
export interface ImagesWish extends MediaWish {
  count: number;
}
export interface VideoWish extends MediaWish {
  seconds: number;
  /** Only where the model leaves the choice. */
  audio?: boolean;
}
/** At the price that somebody has seen: `maxUsd` of it, exactly. */
interface Accepted {
  prompt: string;
  acceptedMaxUsd: number;
}
export interface ImagesOrder extends ImagesWish, Accepted {
  /** An image to start from: one's own, or one of this post. */
  from?: { ref: string; postId: string };
}
export interface VideoOrder extends VideoWish, Accepted {
  postId: string;
  /** An image of the post, or one's own, to begin with. */
  firstFrameRef?: string;
}

/** What something would cost, and what there is for it. */
export interface AiPrice {
  /** It never comes to more, but for a price that changes meanwhile. */
  maxUsd: number;
  usualUsd: number | null;
  /** The publication's, for a month. */
  limitUsd: number;
  leftUsd: number;
  /** The Switchboard's own budget is used up. */
  serverLimitReached: boolean;
  /** Whether it would be let through now. */
  fits: boolean;
  /** Sentences for beside the price. */
  notes: readonly string[];
}

/** What a model can be asked for. An empty list leaves no choice. */
export interface AiChoice {
  privacy: string;
  mayKeep: boolean;
  /** Why it can't be used now. Then there are no choices. */
  problem: string | null;
  shapes: readonly string[];
  resolutions: readonly string[];
  /** Lengths of a video. */
  seconds: readonly number[];
  /** Whether a video's sound can be left out. */
  audioChoice: boolean;
  /** Whether it can start from an image. */
  takesImage: boolean;
}
/** Null for what the person may not use. */
export type AiChoices = Readonly<Record<AiKind, AiChoice | null>>;

// ── coming back for an answer ─────────────────────────────────────────────

export interface AiAnswers {
  draft: AiDraft;
  rewrite: AiRewrite;
  teasers: AiTeasers;
  check: AiCheck;
  prompt: AiPrompt;
  images: AiImages;
  video: AiVideo;
}
/** What has come of a question that this person asked some time ago. */
export type Kept =
  | { is: "running" }
  /** There is none, or it was more than a day ago. */
  | { is: "gone" }
  | { is: "failed"; why: Refusal }
  | { is: "there"; answers: Partial<AiAnswers> };
