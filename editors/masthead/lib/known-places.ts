/**
 * What the server knows of posts on their way and doesn't write into them: what
 * can be done about a place, the exact text that it gets, and what holds up
 * publishing as a whole. It is asked for, and not a part of the snapshot.
 */
import type { Delivery } from "./newsroom.js";

export interface CopyMedia {
  /** Masthead's own copy of the file, as the place gets it. */
  url: string;
  alt: string;
  kind: "IMAGE" | "VIDEO";
  mimeType: string;
}

/** The sealed copy: exactly what was approved for the place. */
export interface PlaceCopy {
  title: string;
  text: string;
  html: string;
  excerpt: string;
  tags: readonly string[];
  /** The main post's, where this points to it. */
  link: string | null;
  media: readonly CopyMedia[];
}

export interface KnownPlace {
  channelId: string;
  status: Delivery["status"];
  /** What it says is about the delivery with this `at`, and no other. */
  at: string;
  error: string | null;
  /** When it was last handed over, and as whom. */
  triedAt: string | null;
  account: string | null;
  canRetry: boolean;
  /** Why it can't be sent again yet: an earlier send can still arrive. */
  stillWaiting: string | null;
  canConfirm: boolean;
  /** Others wait for its link, so "it is there" needs it. */
  needsLink: boolean;
  /** Also for some places on their way. */
  canSkip: boolean;
  /** Where to look, or to publish by hand. */
  where: string | null;
  /** How to publish it by hand. */
  steps: readonly string[];
  /** Null if there is none, or nobody needs it now. */
  copy: PlaceCopy | null;
}

/** A post that isn't sent although it is due. */
export interface HeldPost {
  postId: string;
  reason: string;
  since: string;
  /** Whether it goes on by itself. Otherwise it needs another time. */
  passes: boolean;
}

export interface KnownPost {
  held: HeldPost | null;
  places: readonly KnownPlace[];
}

/** What may keep posts from going out, whichever they are. */
export interface PublishingState {
  /** Whoever runs the Switchboard has switched it off. */
  isOff: boolean;
  /** In sentences, with what to do. Empty if all is well. */
  troubles: readonly string[];
  /** Why links and images lead nowhere, or null. */
  publicAddressMissing: string | null;
  /** For admins, and empty for others. */
  held: readonly HeldPost[];
}

/** The last call to a website of one's own. */
export interface SiteCall {
  event: string;
  at: string;
  tries: number;
  /** Null while Masthead still tries. */
  ok: boolean | null;
  problem: string | null;
}

/** Where the publication's articles live. */
export interface Site {
  /** The built-in blog. It answers only once an article is out. */
  blogAddress: string;
  feedAddress: string;
  /** With `{slug}`. Null for the built-in pages. */
  address: string | null;
  /** These two are null for all but admins. */
  refreshUrl: string | null;
  hasSecret: boolean | null;
  /** Null for authors, and before the first call. */
  lastCall: SiteCall | null;
}

export interface SiteChoice {
  address: string | null;
  refreshUrl: string | null;
}

export interface SavedSite extends Site {
  /** Only if it is new, and never again. */
  secret: string | null;
  /** Masthead itself can't open the site, and what comes of that. */
  warning: string | null;
}
